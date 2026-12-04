//go:build integration

// handler/passkey_authenticator_integration_test.go — a software passkey for
// the passkey integration tests: what a phone does between "begin" and
// "finish", done in Go. It makes a P-256 key pair, answers a create challenge
// with a "none" attestation, and signs get challenges, so the tests drive the
// real endpoints and the real library checks with nothing mocked.

package handler

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"testing"

	"github.com/go-webauthn/webauthn/protocol/webauthncbor"
	"github.com/go-webauthn/webauthn/protocol/webauthncose"
	"github.com/stretchr/testify/require"
)

// The authenticator-data flag bits (WebAuthn §6.1).
const (
	flagUserPresent    byte = 0x01
	flagUserVerified   byte = 0x04
	flagBackupEligible byte = 0x08
	flagBackedUp       byte = 0x10
	flagAttestedData   byte = 0x40
)

// testOrigin is the page origin every test request claims. In dev (no
// PUBLIC_ORIGIN) the server accepts any localhost origin, with relying-party
// id "localhost".
const (
	testOrigin = "http://localhost:8080"
	testRPID   = "localhost"
)

var b64 = base64.RawURLEncoding

// softPasskey is one passkey on one pretend device. Its flags are those of a
// synced passkey (iCloud Keychain, Google Password Manager): backup eligible
// and backed up, and a counter that stays at 0 unless a test moves it.
type softPasskey struct {
	t          *testing.T
	key        *ecdsa.PrivateKey
	credID     []byte
	userHandle []byte
	signCount  uint32
	// skipUV makes a device that only saw a tap and never checked its owner
	// (no Face ID, fingerprint or PIN): the user-verified flag is left off.
	skipUV bool
}

func newSoftPasskey(t *testing.T) *softPasskey {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	id := make([]byte, 16)
	_, err = rand.Read(id)
	require.NoError(t, err)
	return &softPasskey{t: t, key: key, credID: id}
}

// beginOptions is the part of a begin response a device reads.
type beginOptions struct {
	PublicKey struct {
		Challenge string `json:"challenge"`
		User      struct {
			ID string `json:"id"`
		} `json:"user"`
		RP struct {
			ID string `json:"id"`
		} `json:"rp"`
		RPID string `json:"rpId"`
	} `json:"publicKey"`
}

func (p *softPasskey) clientData(kind, challenge string) []byte {
	p.t.Helper()
	cd, err := json.Marshal(map[string]any{
		"type":        kind,
		"challenge":   challenge,
		"origin":      testOrigin,
		"crossOrigin": false,
	})
	require.NoError(p.t, err)
	return cd
}

func (p *softPasskey) authData(flags byte, attested []byte) []byte {
	if p.skipUV {
		flags &^= flagUserVerified
	}
	rpHash := sha256.Sum256([]byte(testRPID))
	out := append([]byte{}, rpHash[:]...)
	out = append(out, flags)
	out = binary.BigEndian.AppendUint32(out, p.signCount)
	return append(out, attested...)
}

// create answers a begin response from signup or register: the JSON body
// navigator.credentials.create's credential serialises to.
func (p *softPasskey) create(begin []byte) map[string]any {
	p.t.Helper()
	var opts beginOptions
	require.NoError(p.t, json.Unmarshal(begin, &opts))
	require.Equal(p.t, testRPID, opts.PublicKey.RP.ID, "the relying party a device is asked to make a passkey for")
	handle, err := b64.DecodeString(opts.PublicKey.User.ID)
	require.NoError(p.t, err)
	p.userHandle = handle

	cose, err := webauthncbor.Marshal(webauthncose.EC2PublicKeyData{
		PublicKeyData: webauthncose.PublicKeyData{
			KeyType:   int64(webauthncose.EllipticKey),
			Algorithm: int64(webauthncose.AlgES256),
		},
		Curve:  int64(webauthncose.P256),
		XCoord: p.key.X.FillBytes(make([]byte, 32)),
		YCoord: p.key.Y.FillBytes(make([]byte, 32)),
	})
	require.NoError(p.t, err)
	attested := make([]byte, 16) // AAGUID: all zeros, as many passkey providers send
	attested = binary.BigEndian.AppendUint16(attested, uint16(len(p.credID)))
	attested = append(attested, p.credID...)
	attested = append(attested, cose...)

	flags := flagUserPresent | flagUserVerified | flagBackupEligible | flagBackedUp | flagAttestedData
	attObj, err := webauthncbor.Marshal(struct {
		Fmt      string         `cbor:"fmt"`
		AttStmt  map[string]any `cbor:"attStmt"`
		AuthData []byte         `cbor:"authData"`
	}{Fmt: "none", AttStmt: map[string]any{}, AuthData: p.authData(flags, attested)})
	require.NoError(p.t, err)

	return map[string]any{
		"id":    b64.EncodeToString(p.credID),
		"rawId": b64.EncodeToString(p.credID),
		"type":  "public-key",
		"response": map[string]any{
			"clientDataJSON":    b64.EncodeToString(p.clientData("webauthn.create", opts.PublicKey.Challenge)),
			"attestationObject": b64.EncodeToString(attObj),
			"transports":        []string{"internal", "hybrid"},
		},
		"clientExtensionResults":  map[string]any{},
		"authenticatorAttachment": "platform",
	}
}

// get answers a login begin response, signing it with this passkey's key.
func (p *softPasskey) get(begin []byte) map[string]any {
	p.t.Helper()
	var opts beginOptions
	require.NoError(p.t, json.Unmarshal(begin, &opts))
	require.Equal(p.t, testRPID, opts.PublicKey.RPID)

	cd := p.clientData("webauthn.get", opts.PublicKey.Challenge)
	ad := p.authData(flagUserPresent|flagUserVerified|flagBackupEligible|flagBackedUp, nil)
	cdHash := sha256.Sum256(cd)
	digest := sha256.Sum256(append(append([]byte{}, ad...), cdHash[:]...))
	sig, err := ecdsa.SignASN1(rand.Reader, p.key, digest[:])
	require.NoError(p.t, err)

	return map[string]any{
		"id":    b64.EncodeToString(p.credID),
		"rawId": b64.EncodeToString(p.credID),
		"type":  "public-key",
		"response": map[string]any{
			"clientDataJSON":    b64.EncodeToString(cd),
			"authenticatorData": b64.EncodeToString(ad),
			"signature":         b64.EncodeToString(sig),
			"userHandle":        b64.EncodeToString(p.userHandle),
		},
		"clientExtensionResults":  map[string]any{},
		"authenticatorAttachment": "platform",
	}
}
