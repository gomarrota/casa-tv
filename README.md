# Casa TV

Romanian and Spanish live TV with an Xtream-compatible API and hourly catalogue updates.

HTTP server for compatible players: **http://telecasa.us.ci** (port 80).

The domain was registered on DNSHE on 2026-12-06 and connected to the Cloudflare Worker. Cloudflare confirms active DNS. An [external network check](https://github.com/gomarrota/casa-tv/actions/runs/47583100209) passed for HTTP and HTTPS on 2026-12-06: direct HTTP 200 without redirects, authenticated API enforcement, and web-player CORS preflight. HTTPS is also available at **https://telecasa.us.ci** and **https://casa-tv.leolibros955.workers.dev**. A live authenticated check on the new HTTPS hostname returned an active account and 668 channels (250 Romanian, 418 Spanish). These checks do not confirm individual video playback.

HTTP endpoint for native players: **http://casa-tv.leolibros955.workers.dev** (port 80). An external curl probe returned HTTP 200 without a redirect on 2026-12-05. The API preserves the requested scheme in account metadata and exported playback links. HTTP sends login details without encryption; prefer HTTPS when the player supports it.

Browsers force HTTPS on all `.dev` domains through HSTS preloading. An HTTP-only web player therefore needs a separate hostname outside such a preloaded domain. The API permits cross-origin GET/HEAD requests and OPTIONS preflights, but this does not remove browser mixed-content restrictions or add CORS support to upstream video servers. Login and catalogue access are separate from successful video playback.

## Status

The Worker is deployed on Cloudflare's free tier. The hourly GitHub Actions workflow refreshes a custom selection of 40 Romanian and 36 Spanish services requested by the owner on 2026-12-06. Only requested services actually present in the sources are published, in the requested order within each country. The current counts and missing names are published in [status/channel-counts.json](status/channel-counts.json). Entries have not all been playback-tested.

The Android TV test APK was built and its signature verified. It supports Android 6.0 or later, pending testing on the target box. The APK and complete Android source package were supplied separately. This repository contains the server and catalogue automation.

## Xtream login

Use the server URL above without `/player_api.php`. The username and password are chosen privately by the owner and stored as **Secret** runtime variables on the `casa-tv` Worker:

- `XTREAM_USERNAME`
- `XTREAM_PASSWORD`

Both variables must be present for authenticated API requests to work. Use a separate, strong password for this service. Credentials are never committed here. This setup has one configured viewer account.

## Automatic updates

Domain renewal is separate from catalogue refreshes. `.github/workflows/renew.yml` checks `telecasa.us.ci` weekly when the repository variable `DNSHE_RENEWAL_ENABLED` is `true`. It needs `DNSHE_API_KEY` and `DNSHE_API_SECRET` in GitHub Actions secrets. Do not put credentials in this repository. The renewal remains disabled until those credentials and the variable are configured. The script verifies the exact domain and domain ID, renews active domains only in the normal free renewal window, avoids expired/redemption states, and checks that the provider confirms zero cost and a later expiry. Initial expiry is 2027-12-06; registration is annual with free renewals, rather than a guarantee of perpetual ownership.

`.github/workflows/update.yml` runs hourly at 17 minutes past the hour (UTC), and can be run manually from GitHub Actions. GitHub may delay scheduled jobs. No paid services or Cloudflare deployment token are required for catalogue refreshes.

The updater reads IPTV-Scraper-Zilla's mixed playlist, iptv-org's Romania and Spain country lists, TDTChannels, Free-TV country lists and the additional Romanian audio playlist configured in sources.json. It also checks dearbulut/IPTV Nexus, DuckKota, hmlendea, toporan, Teleonline and dmandache. Nexus country API responses supply every listed alternative for each requested service. Casa TV checks candidate media and browser CORS support and records the result. Unverified and native-player alternatives can be published for the owner to review. It filters by country metadata, channel IDs, and explicit name mappings. Unknown entries in the mixed playlist are excluded. This selects channels from Romania and Spain, rather than all Spanish-language channels worldwide.

[server/selection.mjs](server/selection.mjs) contains the owner's exact channel selection and known service aliases. The selection is applied on every refresh, including cached source data. Quality/source duplicates become alternative streams for one displayed channel. Regional, international, English-language, and numbered sister services are not used as substitutes for a missing requested service. A requested service that later appears in a source is included automatically when its identity matches. The missing list describes catalogue availability, not a successful playback test.

Each hourly update also checks HLS manifests and a small media-fragment sample, then puts streams passing Blink-origin CORS checks first. Definite 400/401/404/410, invalid media and unsupported DRM links are removed; 403 and network failures remain flagged because a remote runner cannot determine whether a stream works in the viewer's region. [status/stream-audit.json](status/stream-audit.json) records the checks; `playback` in the counts report distinguishes unavailable, unverified and native-only services. A sample is not a decoder test. TDTChannels' published official HLS links provide additional Spanish alternatives. The API gives third-party players stable Casa TV `.m3u8` playback URLs while the custom Android app keeps access to the stream alternatives and required headers.

Entries with the same identity share a stable numeric stream ID and retain alternative URLs. Failed sources keep their last successful snapshot when available. If every source fails, the workflow leaves the previous published catalogue in place.

The workflow publishes `public/catalog.json` and `status/channel-counts.json`. The Worker reads the public catalogue and caches it briefly. Catalogue updates require no code redeployment. The public catalogue contains upstream public stream links; the private Xtream password is not part of it. The Worker itself requires authentication before returning playlists or playback redirects.

Source-code changes to `server/worker.mjs` need a separate Worker deployment, through Cloudflare's code editor or Wrangler. Code deployment and channel-list updates are separate operations. Application invocation logs are disabled to avoid retaining credential-bearing Xtream request URLs.

## Playback and limits

The app streams video directly from upstream providers. The server stores links and metadata; it does not record, relay, or transcode video. This is a live-TV subset of the Xtream interface, not the original Xtream Codes panel. It supplies no paid-channel entitlement, EPG schedule, catch-up, VOD, or series library.

Channel availability, device codecs, geographical restrictions, source permissions, and upstream outages still apply. Use sources that permit the intended use. The advertised connection count is informational and is not enforced by this version. Third-party players may expose URLs containing Xtream credentials.

Stay within GitHub and Cloudflare's free quotas. The selected Worker plan currently provides 100,000 requests per day. There is no guarantee of permanent free quotas or uninterrupted third-party streams.

## Backup feeds in Xtream players

Channels with a second distinct source have an adjacent **(Backup)** entry in the same country. Select that entry if the main feed fails. Hourly checks rank media and browser CORS checks first. The status report labels unverified alternatives and those requiring a native player, and lists channels that still have no second source. Playback depends on the viewer’s location, browser and upstream server.

The selected Spanish services exclude Televisión Canaria, TV3, TVG and Canal Extremadura TV. Clan is included. Antena 3, laSexta, Nova, Mega and Neox remain in the requested selection and are included through official Atresplayer live discovery. Casa TV resolves the current HLS URL when an authenticated player opens the channel, including a separate legacy-HLS backup option. The broadcaster’s regional and access restrictions still apply. The discovery sequence is also supported by Streamlink’s maintained Atresplayer plugin.

## Android TV test app

Enter the server URL and your private Xtream username/password under **Server login**. Use arrows to browse, OK to play, hold OK or Menu to toggle a favourite, and Back to return from playback. Search, country filters, refresh, and server login are reachable by remote.

The app refreshes its catalogue at launch and every 15 minutes while open. Its saved catalogue and login details are encrypted with an Android Keystore key. Favourites remain attached to stable channel identities when stream URLs change. Playback tries the next stored alternative when ExoPlayer reports a failure. A source may still buffer or remain unreachable.

Another Xtream-compatible Android TV player can use the same three login values. Select HLS / `m3u8` playback if offered. TS-only players and sources needing special headers may not work. The custom Casa TV app supports the common User-Agent, Referer, and Origin header extensions included by this server.

## Development

Node.js 22+ is required for the updater and tests. They have no npm dependencies.

```text
npm test
npm run update
```

For a local API, set `XTREAM_USERNAME` and `XTREAM_PASSWORD`, then run `npm run dev`. The default binds only to `127.0.0.1:8787`. Set `HOST` explicitly for LAN use. Use HTTPS for the hosted server.

The Android source package uses Gradle 9.6.0, Android Gradle Plugin 9.4.0, Android SDK 37, build-tools 36.0.0, and AndroidX Media3 1.11.1. Use a private, backed-up release signing key before distributing a production APK. The supplied APK is a debug test build, not a Play Store release.

## API endpoints

`/player_api.php` uses `username`, `password`, and optional `action` query parameters. Supported actions: `get_live_categories`, `get_live_streams` (optional `category_id`), `get_short_epg`, and `get_simple_data_table`. Empty VOD and series categories are returned for compatibility. `/get.php` exports an authenticated M3U playlist. `/xmltv.php` returns an empty XMLTV file. `/live/USERNAME/PASSWORD/STREAM_ID.m3u8` redirects to the current upstream stream.

## Sources and documentation

- https://github.com/abusaeeidx/IPTV-Scraper-Zilla
- https://github.com/iptv-org/iptv
- https://github.com/LaQuay/TDTChannels
- https://github.com/Free-TV/IPTV
- https://github.com/dacian123CH/romanian-iptv
- https://github.com/streamlink/streamlink/blob/master/src/streamlink/plugins/atresplayer.py
- https://github.com/dearbulut/iptv
- https://github.com/DuckKota/iptv
- https://github.com/hmlendea/iptv-playlist
- https://github.com/toporan/tvro-m3u
- https://github.com/teleonline/listas
- https://github.com/dmandache/my-iptv-playlist
- https://developer.android.com/media/media3/exoplayer/hello-world
- https://developers.cloudflare.com/workers/platform/limits/
- https://docs.github.com/en/billing/concepts/product-billing/github-actions

This project contains original integration code. Third-party Android dependencies retain their respective licenses. Upstream playlist entries and media retain their respective rights and restrictions.
