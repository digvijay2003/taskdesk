//go:build !windows

package main

import "syscall"

// privateUmask makes files of this process private from the start (the relay's socket); it returns the old mask to
// put back.
func privateUmask() (restore func()) {
	old := syscall.Umask(0o177)
	return func() { syscall.Umask(old) }
}
