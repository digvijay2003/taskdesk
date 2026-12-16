-- Site reports (site-reports/src/index.js): which sites refuse servers, counted per server. A server is only an HMAC
-- of the site with that install's own key (server/sitereport.ts), so one server's reports of different sites cannot be
-- linked. No request addresses, no pages, no accounts.
CREATE TABLE reports (
  site TEXT NOT NULL,             -- registrable domain, e.g. example.com
  server TEXT NOT NULL,           -- 32 hex: HMAC(install key, site)
  how TEXT NOT NULL,              -- whose check: cloudflare, akamai, human, imperva, datadome, kasada, denied, agent
  exit TEXT NOT NULL,             -- server, proxy, home
  listed INTEGER NOT NULL,        -- 1 when the site was on Taskdesk's list already
  version TEXT NOT NULL,          -- Taskdesk version of the newest report
  n INTEGER NOT NULL,             -- how many reports (at most one a day per server, site, how and exit)
  first INTEGER NOT NULL,         -- ms
  last INTEGER NOT NULL,          -- ms; rows are deleted 180 days after this
  PRIMARY KEY (site, server, how, exit)
);
CREATE INDEX reports_last ON reports (last);
CREATE TABLE counts (
  k TEXT PRIMARY KEY,             -- "<hashed ip>:<bucket>"
  n INTEGER NOT NULL,
  until INTEGER NOT NULL          -- delete after this time (s)
);
