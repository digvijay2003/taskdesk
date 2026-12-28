#!/usr/bin/env node
// Reads what Android users send back through Google Play: store reviews with text (androidpublisher) and the
// crash and ANR clusters of Android vitals (Play Developer Reporting API). Writes one JSON file for the
// maintainers' triage (.github/workflows/play-feedback.yml uploads it). Reviewer names are left out on purpose.
// Needs PLAY_TOKEN: an OAuth access token of the Play service account with the scopes androidpublisher and
// playdeveloperreporting. Each source fails on its own and says why in `errors`; the file is always written.
// Usage: PLAY_TOKEN=… node scripts/play-feedback.mjs <out.json> [package]
import { writeFileSync } from 'node:fs';

const [out = 'play-feedback.json', pkg = 'dev.dreamshift.mobile'] = process.argv.slice(2);
const token = process.env.PLAY_TOKEN;
if (!token) { console.error('PLAY_TOKEN is not set'); process.exit(2); }

async function call(url, init = {}) {
  const r = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...init.headers } });
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

const result = { package: pkg, at: new Date().toISOString(), reviews: [], issues: [], errors: {} };

try {
  // The API returns only reviews with a comment from the last 7 days.
  const j = await call(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkg}/reviews?maxResults=100`);
  for (const rv of j.reviews ?? []) {
    const c = rv.comments?.find((x) => x.userComment)?.userComment;
    if (!c) continue;
    result.reviews.push({
      id: rv.reviewId,
      at: c.lastModified?.seconds ? new Date(Number(c.lastModified.seconds) * 1000).toISOString() : null,
      stars: c.starRating, text: c.text, lang: c.reviewerLanguage, version: c.appVersionName,
      android: c.androidOsVersion, device: c.deviceMetadata?.productName ?? c.device,
      replied: Boolean(rv.comments?.some((x) => x.developerComment)),
    });
  }
} catch (e) { result.errors.reviews = String(e.message ?? e); }

try {
  const base = `https://playdeveloperreporting.googleapis.com/v1beta1/apps/${pkg}`;
  const j = await call(`${base}/errorIssues:search?pageSize=50&orderBy=errorReportCount%20desc`);
  for (const is of j.errorIssues ?? []) {
    const item = {
      id: is.name?.split('/').pop(), type: is.type, cause: is.cause, location: is.location,
      reports: Number(is.errorReportCount ?? 0), users: Number(is.distinctUsers ?? 0),
      first: is.firstAppVersion?.versionCode, last: is.lastAppVersion?.versionCode,
      lastAt: is.lastErrorReportTime, link: is.issueUri, sample: null,
    };
    try {
      const filter = encodeURIComponent(`errorIssueId = ${item.id}`);
      const s = await call(`${base}/errorReports:search?pageSize=1&filter=${filter}`);
      const rep = s.errorReports?.[0];
      if (rep) item.sample = { text: String(rep.reportText ?? '').slice(0, 6000), version: rep.versionCode, android: rep.osVersion?.apiLevel, device: rep.deviceModel?.marketingName };
    } catch (e) { item.sampleError = String(e.message ?? e).slice(0, 200); }
    result.issues.push(item);
  }
} catch (e) { result.errors.vitals = String(e.message ?? e); }

writeFileSync(out, JSON.stringify(result, null, 1));
console.log(`reviews ${result.reviews.length}, crash/ANR clusters ${result.issues.length}, errors ${Object.keys(result.errors).join(', ') || 'none'}`);
