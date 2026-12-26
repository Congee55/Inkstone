module inkstone/syncadapters

go 1.26.0

require (
	github.com/pkg/sftp v1.13.13
	golang.org/x/crypto v0.62.0
	inkstone/synccore v0.0.0
)

require (
	github.com/kr/fs v0.1.0 // indirect
	golang.org/x/oauth2 v0.34.0 // indirect
	golang.org/x/sys v0.51.0 // indirect
)

replace inkstone/synccore => ../sync-core
