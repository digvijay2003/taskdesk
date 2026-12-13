# shellcheck shell=bash
# Taskdesk's 1-Click image: the first interactive root login finishes the setup and makes you the first person. On the
# Taskdesk network (the default, no account needed: scripts/server/mesh-first.sh) it prints your invite link; with
# /etc/taskdesk/network set to tailscale it puts the server on your tailnet (scripts/server/tailnet.sh). Done once:
# after that this file does nothing. Written by the image build (deploy/marketplace/digitalocean); delete it to never
# be asked.
if [ "$(id -u)" = 0 ] && [ -t 0 ] && [ -t 1 ] && [ ! -f /srv/taskdesk/data/people.json ] \
  && [ -x /opt/taskdesk-deploy/scripts/server/tailnet.sh ] && ! pgrep -f taskdesk-deploy/scripts/bootstrap.sh >/dev/null; then
  if [ "$(head -1 /etc/taskdesk/network 2>/dev/null)" = tailscale ] || [ ! -x /opt/taskdesk-deploy/scripts/server/mesh-first.sh ]; then
    echo
    echo "Welcome to Taskdesk. One step left: put this server on your Tailscale tailnet (free for personal use)."
    echo "Tailscale prints a sign-in link; open it on any device and sign in. Ctrl-C skips it for now."
    echo
    /opt/taskdesk-deploy/scripts/server/tailnet.sh || echo "Not finished. Run it again: sudo /opt/taskdesk-deploy/scripts/server/tailnet.sh"
  else
    echo
    echo "Welcome to Taskdesk. One step left: its own private network for your devices (about a minute)."
    echo "At the end you get an invite link for the desktop app on a computer (your phone gets its own code there). Ctrl-C skips it for now."
    echo
    /opt/taskdesk-deploy/scripts/server/mesh-first.sh || echo "Not finished. Run it again: sudo /opt/taskdesk-deploy/scripts/server/mesh-first.sh"
  fi
fi
