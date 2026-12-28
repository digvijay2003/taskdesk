//go:build windows

package main

// privateUmask: the relay runs on Linux servers; this only lets it build elsewhere (as hup_other.go). Windows has no
// umask: its socket is a named pipe with its own access control.
func privateUmask() (restore func()) {
	return func() {}
}
