# Deploy

## Repo name

`informer.srb` is valid — GitHub allows dots in repo names, and **the repo name
does not affect Pages custom domains**. With the CNAME below, the site is served
at the apex domain, not the `github.io/informer.srb/` path.

Renaming to `informer-srb` is optional and only makes the github.io preview URL
less confusing. If renamed, update the git remote. It does not change the domain.

## One-time Pages setup

1. Settings → Pages → Source: **GitHub Actions**.
2. Custom domain: `xn--e1afmdfmc1a.xn--90a3ac` (punycode for `информер.срб`).
3. Wait for the DNS check, then enable **Enforce HTTPS**.
4. Run the `deploy` workflow (push to `main` or manual dispatch).

The root `CNAME` and the build both carry the punycode domain. `.nojekyll` is
published, so no Jekyll processing.

## Cloudflare DNS

While Pages validates the certificate, keep records **DNS only** (grey cloud):

- `A @` → `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
- `AAAA @` → `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153`
- `CNAME www` → `svetozar-skalper-corporation.github.io`

After HTTPS is active, Cloudflare can proxy the apex if desired.

## Stream proxy

The upstream rejects foreign Referers, so `/stream/*` must be a Worker route on
the same domain:

```sh
npx wrangler deploy -c worker/wrangler.toml
```

Set the route in `wrangler.toml` once the zone is live, and keep that route
proxied (orange cloud).

## Checks

- `https://xn--e1afmdfmc1a.xn--90a3ac/` returns 200 over HTTPS.
- `/stream/playlist.m3u8` returns 200.
- `/engine.js`, `/vendor/*`, `/models/*`, `/sounds/*` return 200.
- The page starts muted, then unmutes on the first click or key.
