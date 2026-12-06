// This file holds no Go. Its presence makes frontend/ a separate Go module, so
// `./...` in the root module (go build, go vet, golangci-lint, deadcode) stops
// at this folder. Without it they walk into node_modules: ESLint's dependency
// `flatted` ships a Go package, which golangci-lint then lints as ours.
module uneasy.invalid/frontend

go 1.27.4
