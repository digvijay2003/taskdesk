package meshclient

// Why a join timed out. tsnet.Up only says "context deadline exceeded" when the node never reaches the server's
// control (Headscale): its first request, the control's key, waits without an error until the deadline. A wrong or
// expired join key fails at once with the control's own words; only an unreachable control ends in the timeout. So
// after a timeout the helper asks the control once itself, step by step (name, port, certificate, answer), and says
// which step failed: the start page then shows "no answer on port 443" instead of a Go error.

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"syscall"
	"time"
)

// reachTimeout bounds the whole check.
const reachTimeout = 15 * time.Second

// upError is the error of a failed ts.Up: a timeout gets the reason from reachControl, everything else stays as it is.
func upError(ctx context.Context, control string, err error) error {
	if !errors.Is(err, context.DeadlineExceeded) || ctx.Err() != nil {
		return fmt.Errorf("meshclient: joining the mesh: %w", err)
	}
	why := reachControl(ctx, control)
	if why == "" {
		why = fmt.Sprintf("its control server %s answers on this computer, but the network did not come up within 60 s", hostOf(control))
	}
	return fmt.Errorf("meshclient: joining the mesh timed out: %s: %w", why, err)
}

func hostOf(control string) string {
	if u, err := url.Parse(control); err == nil && u.Host != "" {
		return u.Hostname()
	}
	return control
}

// reachControl asks the control the way a browser would and answers why it cannot be reached, or "" when it answers.
func reachControl(ctx context.Context, control string) string {
	u, err := url.Parse(control)
	if err != nil || u.Hostname() == "" {
		return fmt.Sprintf("the control address %q is not valid", control)
	}
	host, port := u.Hostname(), u.Port()
	if port == "" {
		port = "443"
		if u.Scheme == "http" {
			port = "80"
		}
	}
	ctx, cancel := context.WithTimeout(ctx, reachTimeout)
	defer cancel()
	secs := int(reachTimeout / time.Second)
	if net.ParseIP(host) == nil {
		if _, err := net.DefaultResolver.LookupHost(ctx, host); err != nil {
			if ctx.Err() != nil {
				return fmt.Sprintf("the name %s got no answer from this network's DNS within %d s", host, secs)
			}
			return fmt.Sprintf("the name %s does not resolve on this network (DNS: %v)", host, err)
		}
	}
	var d net.Dialer
	c, err := d.DialContext(ctx, "tcp", net.JoinHostPort(host, port))
	if err != nil {
		var ne net.Error
		switch {
		case ctx.Err() != nil || (errors.As(err, &ne) && ne.Timeout()):
			return fmt.Sprintf("no answer from %s on port %s within %d s: a firewall, VPN or proxy on this network may block it", host, port, secs)
		case isRefused(err):
			return fmt.Sprintf("%s refuses connections on port %s", host, port)
		default:
			return fmt.Sprintf("connecting to %s on port %s failed: %v", host, port, err)
		}
	}
	c.Close()
	key := u.JoinPath("key")
	key.RawQuery = "v=1"
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, key.String(), nil)
	resp, err := (&http.Client{Transport: &http.Transport{Proxy: nil}}).Do(req)
	if err != nil {
		switch {
		case isCertError(err):
			return fmt.Sprintf("this computer does not trust the certificate of %s (check its date and time; a VPN or security program may replace certificates): %v", host, err)
		case ctx.Err() != nil:
			return fmt.Sprintf("%s took the connection but sent no answer within %d s: a proxy or security program on this network may hold it", host, secs)
		default:
			return fmt.Sprintf("the request to %s failed: %v", host, err)
		}
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Sprintf("%s answered HTTP %d instead of the network's key: is it the right server?", host, resp.StatusCode)
	}
	return ""
}

func isCertError(err error) bool {
	var verify *tls.CertificateVerificationError
	var unknown x509.UnknownAuthorityError
	var invalid x509.CertificateInvalidError
	var host x509.HostnameError
	return errors.As(err, &verify) || errors.As(err, &unknown) || errors.As(err, &invalid) || errors.As(err, &host)
}

// isRefused: nothing listens on the port (ECONNREFUSED; Windows says it in words).
func isRefused(err error) bool {
	return errors.Is(err, syscall.ECONNREFUSED) || strings.Contains(strings.ToLower(err.Error()), "refused")
}
