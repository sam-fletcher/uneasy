package handler

// scene_waits_test.go — who a turn scene waits on (DECISIONS, "Who the scene
// waits on"), as the pure rule over ListSceneSeats' rows. Player 1 owns the
// scene throughout.

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

func TestSceneWaitees(t *testing.T) {
	const (
		alice, bob, carol, dan = 1, 2, 3, 4 // alice owns the scene
		nothing, out           = answerNothingToAdd, answerSitOut
	)
	// in has a character, watching doesn't; spoke is their last in-character post.
	type seat = dbgen.ListSceneSeatsRow
	in := func(p int64, mod ...func(*seat)) seat {
		s := seat{PlayerID: p, HasCharacter: p != alice}
		for _, f := range mod {
			f(&s)
		}
		return s
	}
	watching := func(p int64, mod ...func(*seat)) seat {
		s := seat{PlayerID: p}
		for _, f := range mod {
			f(&s)
		}
		return s
	}
	spoke := func(post int64) func(*seat) { return func(s *seat) { s.SpokePostID = post } }
	answered := func(a string) func(*seat) { return func(s *seat) { s.Answer = a } }
	called := func(s *seat) { s.Called = true }
	// free marks a character nobody plays (the query says it on every row).
	free := func(seats ...seat) []seat {
		for i := range seats {
			seats[i].CharacterFree = true
		}
		return seats
	}

	cases := []struct {
		name  string
		seats []seat
		want  []int64
	}{
		{"the owner alone: their own move", []seat{in(alice)}, []int64{alice}},
		{"a new scene with two waits on the other", []seat{in(alice), in(bob)}, []int64{bob}},
		{"two players, the other has spoken: the owner", []seat{in(alice), in(bob, spoke(9))}, []int64{alice}},
		{"four with a free character: the player in it and both without",
			free(in(alice), in(bob), watching(carol), watching(dan)), []int64{bob, carol, dan}},
		{"everyone sits out: whoever is in the scene",
			free(in(alice), in(bob), watching(carol, answered(out)), watching(dan, answered(out))), []int64{bob}},
		{"everyone sits out of an owner-alone scene: the owner",
			free(in(alice), watching(bob, answered(out))), []int64{alice}},
		{"a claim leaves the claimer waited on", []seat{in(alice), in(bob), in(carol), watching(dan)},
			[]int64{bob, carol}},
		{"the last speaker waits for someone else",
			[]seat{in(alice, spoke(3)), in(bob, spoke(5)), in(carol)}, []int64{alice, carol}},
		{"the owner speaking last", []seat{in(alice, spoke(8)), in(bob, spoke(5))}, []int64{bob}},
		{"everyone else has nothing to add: the owner",
			[]seat{in(alice), in(bob, answered(nothing)), in(carol, answered(nothing))}, []int64{alice}},
		{"even if the owner spoke last",
			[]seat{in(alice, spoke(8)), in(bob, answered(nothing))}, []int64{alice}},
		{"a mention after a press",
			[]seat{in(alice), in(bob, called), in(carol, answered(nothing))}, []int64{bob}},
		{"a mention of the last speaker",
			[]seat{in(alice, spoke(2)), in(bob, spoke(5), called)}, []int64{alice, bob}},
		{"pressing again after a mention",
			[]seat{in(alice, spoke(2)), in(bob, spoke(5), called, answered(nothing))}, []int64{alice}},
		{"undoing that press: still waited on, though they spoke last",
			[]seat{in(alice, spoke(2)), in(bob, spoke(5), called)}, []int64{alice, bob}},
		{"a player without a character while none is free", []seat{in(alice), in(bob), watching(carol, called)},
			[]int64{bob}},
	}
	for _, tc := range cases {
		got, _ := sceneWaitees(alice, tc.seats)
		assert.Equal(t, tc.want, got, tc.name)
		assert.NotEmpty(t, got, tc.name)
	}
}

// What the screens draw their buttons from.
func TestSceneWaitees_Turn(t *testing.T) {
	seats := []dbgen.ListSceneSeatsRow{
		{PlayerID: 1, CharacterFree: true},
		{PlayerID: 2, HasCharacter: true, Answer: answerNothingToAdd, CharacterFree: true},
		{PlayerID: 3, Answer: answerSitOut, CharacterFree: true},
		{PlayerID: 4, CharacterFree: true},
	}
	_, turn := sceneWaitees(1, seats)
	assert.False(t, turn.NobodyPlaying, "player 4 still owes an answer")
	_, all := sceneWaitees(1, seats[:3])
	assert.True(t, all.NobodyPlaying, "everyone without a character has sat out")
	_, none := sceneWaitees(1, seats[:2])
	assert.False(t, none.NobodyPlaying, "a free character, but nobody sat out")
	assert.Equal(t, []int64{2}, turn.Cast)
	assert.Equal(t, []int64{2}, turn.NothingToAdd)
	assert.Equal(t, []int64{3}, turn.SittingOut)
	assert.True(t, turn.CharacterFree)
	assert.False(t, turn.EveryoneDone, "player 4 still owes an answer on the free character")

	seats[3].Answer = answerSitOut
	_, turn = sceneWaitees(1, seats)
	assert.True(t, turn.EveryoneDone, "a player who is only sitting out doesn't count against it")

	_, turn = sceneWaitees(1, seats[:1])
	assert.True(t, turn.EveryoneDone, "alone with nobody left to ask")
	assert.NotNil(t, turn.Cast)
}

func TestSceneMarks(t *testing.T) {
	m := sceneMarks(7, 1, []dbgen.ListSceneSeatsRow{
		{PlayerID: 1},
		{PlayerID: 2},
		{PlayerID: 3, SpokePostID: 12},
		{PlayerID: 4, Pressed: true},
		{PlayerID: 5, Called: true},
	})
	assert.Equal(t, map[int64]int64{1: 0, 2: 0, 3: 12, 4: 0, 5: 0}, m.Spoke)
	assert.Equal(t, map[int64]bool{1: false, 2: true, 3: false, 4: false, 5: true}, m.Opening,
		"the owner never, nor anyone who has spoken or pressed; a mention is not acting")
}

// Only a scene in play has marks, so a roll's or a plan's wait never restarts a
// reminder because someone spoke. No query is made: q is nil.
func TestFillSceneWaits_OnlyASceneInPlay(t *testing.T) {
	id := int64(7)
	rs := model.RowState{Kind: model.RowStateSceneSetting, SceneID: &id, ActingPlayerIDs: []int64{2}}
	require.NoError(t, fillSceneWaits(context.Background(), nil, &rs, []dbgen.Scene{{ID: id}}))
	assert.Nil(t, rs.SceneMarks)
	assert.Equal(t, []int64{2}, rs.ActingPlayerIDs)
}

func TestSceneRefusal(t *testing.T) {
	seats := []dbgen.ListSceneSeatsRow{
		{PlayerID: 1},
		{PlayerID: 2, HasCharacter: true},
		{PlayerID: 3},
	}
	freeSeats := []dbgen.ListSceneSeatsRow{{PlayerID: 3, CharacterFree: true}}
	assert.NotEmpty(t, sceneRefusal(1, 1, answerNothingToAdd, seats), "the owner ends the scene instead")
	assert.Empty(t, sceneRefusal(1, 2, answerNothingToAdd, seats))
	assert.NotEmpty(t, sceneRefusal(1, 3, answerNothingToAdd, seats), "no character")
	assert.NotEmpty(t, sceneRefusal(1, 2, answerSitOut, seats), "has a character")
	assert.NotEmpty(t, sceneRefusal(1, 3, answerSitOut, seats), "nothing free")
	assert.Empty(t, sceneRefusal(1, 3, answerSitOut, freeSeats))
}
