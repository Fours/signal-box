# Deploying the demo site

The demo site (`site/`: the signalling panel, the same panel on Little Railway at `little-railway/`, the how-it-works page at `how-it-works/`, the hunt page at `hunt/`, the write-up at `design/`, and the hunt's recorded runs at `runs/`) is a static build, `site/dist/`, hosted on **S3 behind CloudFront**, the same way as the portfolio. Nothing runs behind it: the railway runs in the visitor's browser, in a Web Worker ([0008](docs/decisions/0008-the-simulation-runs-in-a-web-worker.md)). Signal Box is an app, never published to npm ([0004](docs/decisions/0004-an-app-not-a-library.md)).

- **Site:** https://signalbox.kylewillett.com/
- **Bucket:** `kylewillett.com`, objects under the `signal-box/` prefix (`s3://kylewillett.com/signal-box/`)
- **Region:** `us-east-1`
- **Served at a subdomain root.** CloudFront's **Origin Path** is `/signal-box`, so the site sees itself at `/`. That's why Vite's `base` stays the default `/` and the site needs no path rewriting.
- The bucket stays **private**. CloudFront reads it through an **Origin Access Control (OAC)**.
- **A CloudFront Function serves folder URLs.** S3 behind OAC serves exact keys only, and the default root object covers just `/`, so without it `/how-it-works/`, `/hunt/`, `/design/` and `/little-railway/` are a 403. The function is rate-limiter's `rate-limiter-folder-index` ([its source](https://github.com/Fours/rate-limiter/blob/main/deploy/cloudfront-function.js) and [record](https://github.com/Fours/rate-limiter/blob/main/docs/decisions/0035-folder-urls-with-a-cloudfront-function.md)), associated with this distribution too. It serves a path ending in `/` from that folder's `index.html`, sends `/how-it-works` to `/how-it-works/` with a 301 that keeps the query string, and passes anything else through. Nothing about it is specific to a site, so there's one copy, and a change to it there changes this site too.

## One-time setup

1. **Install and configure the AWS CLI** with the shared deployer's credentials (one IAM user deploys every site in the bucket):
   ```bash
   aws configure
   ```
   See [IAM permissions](#iam-permissions).

2. **Create the distribution.**
   - Origin: the `kylewillett.com` bucket's S3 (REST) endpoint, not the website endpoint, with **Origin Access Control**. Origin path: `/signal-box`.
   - Default cache behaviour: redirect HTTP to HTTPS, the `CachingOptimized` policy, and under **Function associations**, _Viewer request_ → CloudFront Functions → `rate-limiter-folder-index`.
   - Alternate domain name: `signalbox.kylewillett.com`, with the existing `*.kylewillett.com` ACM certificate.
   - Default root object: `index.html`.
   - Then add the statement CloudFront offers to the **bucket policy**, so this distribution can read objects. Add it beside the other sites' statements rather than replacing them.

3. **DNS.** In Route 53, an `A` (and `AAAA`) alias record for `signalbox.kylewillett.com` pointing at the distribution.

4. **Let the deployer invalidate it.** Add the distribution's ARN to the shared deployer's `InvalidateCloudFront` statement (see [IAM permissions](#iam-permissions)).

5. **Give the deploy script the distribution ID.** The real file is gitignored, so the ID never gets committed:
   ```bash
   cp scripts/deploy.config.local.example scripts/deploy.config.local
   # edit scripts/deploy.config.local and set CLOUDFRONT_DISTRIBUTION_ID
   ```
   Or export `CLOUDFRONT_DISTRIBUTION_ID` in your shell instead.

6. **PostHog's key.** The site reads it from `site/.env.local`, which is gitignored too. It's the portfolio's PostHog project:
   ```bash
   cp site/.env.example site/.env.local
   # edit site/.env.local and set the key
   ```
   The deploy script refuses to run without it, since the site would build and work but never count a visit.

## Deploy

```bash
npm run deploy
```

That runs [`scripts/deploy.sh`](scripts/deploy.sh), which:

1. **Builds** the site (`npm run site:build` → `site/dist/`).
2. **Syncs assets** to `s3://kylewillett.com/signal-box/` with a 1-year immutable cache: the page's and the worker's bundles, the 3D scene's, Backstage's and PostHog's chunks, and the how-it-works page's and the write-up's pictures. Their names are content-hashed, so they can be cached forever. `--delete` prunes old bundles. The build's chunk list, `.vite/chunks.json`, which `e2e/bundle.spec.ts` reads, stays behind.
3. **Uploads the favicon** from `site/public/` with a 1-day cache, since its name never changes.
4. **Uploads the HTML pages**, `index.html`, `little-railway/index.html`, `how-it-works/index.html`, `hunt/index.html` and `design/index.html`, with `Cache-Control: no-cache`, so a new deploy is picked up immediately.
5. **Uploads the recorded runs**, `runs/*.json`, with `Cache-Control: no-cache` too, since a run recorded again keeps its name.
6. **Invalidates CloudFront** (`/*`) so edge caches serve the new pages.

Then run the Playwright suite against the live site. Nothing is served locally when `E2E_BASE_URL` is set, and the tests drive the deployed panel: the timetable, routes by hand, every fault, the timeline, Backstage, the close-up, Little Railway, and every recorded run on the hunt page. PostHog never loads under Playwright, so the run counts no visits.

```bash
npm run test:e2e:live
```

## Config overrides

The script reads these from the environment or `scripts/deploy.config.local`:

| Variable                     | Default           | Purpose                      |
| ---------------------------- | ----------------- | ---------------------------- |
| `CLOUDFRONT_DISTRIBUTION_ID` | _(required)_      | Distribution to invalidate   |
| `DEPLOY_BUCKET`              | `kylewillett.com` | Target bucket                |
| `DEPLOY_PREFIX`              | `signal-box`      | Key prefix within the bucket |
| `DEPLOY_REGION`              | `us-east-1`       | Bucket region                |

## IAM permissions

All sites in the `kylewillett.com` bucket (portfolio, rate-limiter, troupe, steadfast, signal-box, …) deploy with **one shared deployer IAM user**. Its policy is in [`deploy/iam-policy.json`](deploy/iam-policy.json) and grants exactly what the deploy scripts call:

- `s3:ListBucket` on `kylewillett.com` (so `s3 sync` can diff)
- `s3:PutObject` / `s3:DeleteObject` on the **whole bucket** (`kylewillett.com/*`). This is intentional, because the same user deploys every site's prefix.
- `cloudfront:CreateInvalidation` on each site's distribution

**Adding this site:** don't create a new user. Add this distribution's ARN (`arn:aws:cloudfront::ACCOUNT_ID:distribution/<DIST_ID>`) to the `Resource` list of the deployer's `InvalidateCloudFront` statement. If you skip it, the S3 sync succeeds but the invalidation fails with AccessDenied.

If `s3 sync` ever reports a permission error, add `s3:GetObject` on `arn:aws:s3:::kylewillett.com/*`. Some sync comparisons use it.

Don't deploy with your root account or an admin identity. Keep the deployer scoped to this bucket and these distributions, and rotate its access key periodically.

## Notes

- **A new page** is a new folder in `site/` with an `index.html`, added to `rolldownOptions.input` in `site/vite.config.ts`. The function serves it with no change in CloudFront.
- **If the site is ever served under a URL path** (e.g. `kylewillett.com/signal-box/` instead of a subdomain root), set `base: '/signal-box/'` in `site/vite.config.ts` and rebuild, or the hashed assets will 404.
