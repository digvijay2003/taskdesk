package meshclient

// Not a test: PREVIEW_MANUAL=<mp4 path> go test -run TestManualPreviewServer -timeout 0 starts the preview listeners
// in front of a fake server that answers like Dreamshift's (sandboxed file pages, a shared app with cookies, a
// WebSocket, video) and prints the addresses, so a real browser or web view can be pointed at them by hand.

import (
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

const manualSandbox = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads; connect-src 'self' data: blob:; form-action 'self'"

const manualFilesPage = `<!doctype html><meta charset=utf-8><body><video id=v src=clip.mp4 muted playsinline width=320></video><pre id=o></pre>
<script>
const out={origin:String(location.origin), isolated: (()=>{try{localStorage.x=1;return false}catch(e){return true}})()};
const done=()=>{document.getElementById('o').textContent=JSON.stringify(out);fetch('report',{method:'POST',body:JSON.stringify({kind:'files',...out})}).catch(e=>{})};
(async()=>{
  try{ out.json=(await (await fetch('data.json')).json()).ok }catch(e){out.json='FAIL '+e}
  try{ await fetch('/api/tasks',{mode:'no-cors'}); out.api='sent' }catch(e){out.api='blocked'}
  const v=document.getElementById('v');
  try{ await v.play(); await new Promise(r=>setTimeout(r,2500)); out.t1=v.currentTime; v.currentTime=20; await new Promise(r=>setTimeout(r,2500)); out.t2=v.currentTime; out.dur=v.duration }catch(e){out.play=String(e)}
  done();
})();
</script>`

const manualShareApp = `<!doctype html><meta charset=utf-8><body><h3>shared app</h3><pre id=o></pre>
<script>
const out={origin:location.origin};
(async()=>{
  out.rootRelative=(await (await fetch('/api/hello')).text());
  await fetch('/setcookie'); out.session=(await (await fetch('/whoami')).text());
  out.post=(await (await fetch('/echo',{method:'POST',body:'form-data'})).text());
  try{localStorage.x=location.port; out.ls=localStorage.x}catch(e){out.ls='FAIL'}
  try{ const ws=new WebSocket('ws://'+location.host+'/ws'); await new Promise((r,j)=>{ws.onopen=r;ws.onerror=()=>j('err');setTimeout(()=>j('timeout'),4000)}); ws.send('hi'); out.ws=await new Promise(r=>{ws.onmessage=e=>r(e.data);setTimeout(()=>r('noreply'),3000)}) }catch(e){out.ws='FAIL '+e}
  const other=new URLSearchParams(location.search).get('other');
  if(other){ try{ const r=await fetch(other,{mode:'no-cors'}); out.crossFetch='type:'+r.type }catch(e){out.crossFetch='blocked' }
    out.crossScript=await new Promise(r=>{const s=document.createElement('script');s.src=other;s.onload=()=>r('LOADED');s.onerror=()=>r('blocked');document.head.append(s)}) }
  document.getElementById('o').textContent=JSON.stringify(out);
  fetch('/report',{method:'POST',body:JSON.stringify({kind:'share',...out})});
})();
</script>`

func TestManualPreviewServer(t *testing.T) {
	mp4 := os.Getenv("PREVIEW_MANUAL")
	if mp4 == "" {
		t.Skip("manual only")
	}
	f, err := os.Open(mp4)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	_, _ = f.Stat()
	reports, _ := os.OpenFile(os.Getenv("PREVIEW_REPORTS"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if r.Header.Get("Authorization") != "Bearer BEARER" {
			w.WriteHeader(401)
			return
		}
		switch {
		case p == "/local-browser/tok/page.html":
			w.Header().Set("Content-Security-Policy", manualSandbox)
			w.Header().Set("Access-Control-Allow-Origin", "*")
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			io.WriteString(w, manualFilesPage)
		case p == "/local-browser/tok/data.json":
			w.Header().Set("Access-Control-Allow-Origin", "*")
			io.WriteString(w, `{"ok":"yes"}`)
		case p == "/local-browser/tok/report":
			b, _ := io.ReadAll(r.Body)
			fmt.Fprintln(reports, string(b))
			w.Header().Set("Access-Control-Allow-Origin", "*")
		case p == "/local-browser/tok/clip.mp4":
			w.Header().Set("Access-Control-Allow-Origin", "*")
			http.ServeContent(w, r, "clip.mp4", time.Time{}, f)
		case strings.HasPrefix(p, "/s/") && strings.HasSuffix(p, "/"):
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			io.WriteString(w, manualShareApp)
		case strings.HasSuffix(p, "/api/hello"):
			io.WriteString(w, "hello from "+p)
		case strings.HasSuffix(p, "/setcookie"):
			http.SetCookie(w, &http.Cookie{Name: "sess", Value: "S" + p, Path: "/"})
		case strings.HasSuffix(p, "/whoami"):
			io.WriteString(w, r.Header.Get("Cookie"))
		case strings.HasSuffix(p, "/echo"):
			b, _ := io.ReadAll(r.Body)
			io.WriteString(w, "got:"+string(b))
		case strings.HasSuffix(p, "/report"):
			b, _ := io.ReadAll(r.Body)
			fmt.Fprintln(reports, string(b))
		case strings.HasSuffix(p, "/secret.js"):
			io.WriteString(w, "window.LEAK='other share secret'")
		case strings.HasSuffix(p, "/ws") && r.Header.Get("Upgrade") == "websocket":
			c, brw, _ := w.(http.Hijacker).Hijack()
			defer c.Close()
			sum := sha1.Sum([]byte(r.Header.Get("Sec-WebSocket-Key") + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
			fmt.Fprintf(brw, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", base64.StdEncoding.EncodeToString(sum[:]))
			brw.Flush()
			buf := make([]byte, 256)
			n, _ := brw.Read(buf)
			if n >= 6 {
				mask := buf[2:6]
				pl := make([]byte, n-6)
				for i := range pl {
					pl[i] = buf[6+i] ^ mask[i%4]
				}
				msg := append([]byte("echo:"), pl...)
				brw.Write(append([]byte{0x81, byte(len(msg))}, msg...))
				brw.Flush()
			}
		default:
			w.WriteHeader(404)
		}
	}))
	defer up.Close()
	p := previewFor(t, strings.TrimPrefix(up.URL, "http://"))
	fp, _ := p.Files("BEARER")
	sa, ta, _ := p.Share(shareA, "BEARER")
	sb, tb, _ := p.Share(shareB, "BEARER")
	out, _ := json.Marshal(map[string]any{
		"files": fmt.Sprintf("http://127.0.0.1:%d/local-browser/tok/page.html", fp),
		"shareA": fmt.Sprintf("http://127.0.0.1:%d/__td/open/%s?to=/", sa, ta),
		"shareB": fmt.Sprintf("http://127.0.0.1:%d/__td/open/%s?to=/", sb, tb),
		"shareAcross": fmt.Sprintf("http://127.0.0.1:%d/__td/open/%s?to=%%2F%%3Fother%%3Dhttp%%253A%%252F%%252F127.0.0.1%%253A%d%%252Fsecret.js", sa, ta, sb),
	})
	os.WriteFile(os.Getenv("PREVIEW_URLS"), out, 0o644)
	time.Sleep(20 * time.Minute)
}
