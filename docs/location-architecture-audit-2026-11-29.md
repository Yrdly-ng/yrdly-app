# YRDLY Location & Google Maps Architecture Audit

**Audit date:** 29 November 2026  
**Scope:** `Yrdly-ng/yrdly-app`, `Yrdly-ng/yrdly-mobile`, `Yrdly-ng/yrdly`, and live Supabase project `YRDLY BACKEND` (`yoiyqxtpmxnrrbqqidcs`).  
**Purpose:** Map location dependencies, identify Google billing blast radius, document current fallbacks, and prioritize the mobile signup blocker.

> This is a source-code and live-database audit. The Google Cloud billing account, enabled APIs, quotas, key restrictions, and live API responses were not accessible during this audit. Those items are explicitly marked **not verified**; no claim is made that a particular API is currently disabled.

## Executive summary

1. **Mobile signup is currently dependent on Google Places.** The second onboarding screen uses `GooglePlacesAutocomplete`, requires a selected place with coordinates, then requires a successful State/LGA resolution before it can complete. There is no manual state/LGA fallback in that screen, even though local Nigerian location datasets and selectors exist elsewhere in the mobile codebase. This is the most urgent user-facing issue.
2. **Web onboarding is more resilient.** Its onboarding page combines Google Places results with local State/LGA/Ward datasets. A user can select a local administrative-area result without Google. However, the shared `LocationInput` component returns a skeleton while the Google Places hook is not ready, so other creation flows using that component may still be blocked.
3. **The web and mobile clients have separate Google integrations and credentials.** A key or API fix on one client does not automatically fix the other.
4. **YRDLY's map content comes from Supabase, not Google.** The clients query businesses, events, marketplace posts, and permitted friend locations from Supabase, then convert valid coordinates into map markers. Google is used for map rendering, Places, some geocoding, and directions.
5. **The live database already has PostGIS 3.3.7.** It stores geography columns and supports distance queries. The dedicated Nearby People feature already uses PostGIS `ST_DWithin`; the broader business/post discovery functions rank by Ward/LGA/State rather than calculating actual distance.
6. **A server-side Maps proxy exists, but rollout is incomplete/inconsistent.** Other mobile Places-dependent screens found in the repository include:
- `src/app/settings/location.tsx`: editing the user's location.
- `src/app/create-alert.tsx`: selecting the affected area for a safety/community alert.
- `src/app/marketplace/edit/[id].tsx`: editing a marketplace listing location.
- `src/components/events/CreateEventForm.tsx`: shared event creation form.

Together with onboarding, business creation, event creation and marketplace creation, this confirms that the shared mobile Places component feeds several independent workflows. The onboarding fallback in PR #67 does not yet provide a fallback for all of these creation/edit flows.

The mobile Places wrapper is controlled by a build-time flag. The web Places hook still uses the browser Google Maps JavaScript Places library directly. Mobile map address enrichment calls the server geocoding proxy route directly.
7. **Google billing failure should not erase saved location records.** Records with valid coordinates should still be retrievable from Supabase. Map tiles, autocomplete, geocoding and directions can fail independently.

## Repository scope and boundaries

| Repository | Observed role | Location responsibility |
|---|---|---|
| `Yrdly-ng/yrdly-app` | Next.js web application | Web onboarding, address inputs, Google Maps JS map, map data loading, Maps proxy, directions |
| `Yrdly-ng/yrdly-mobile` | Expo / React Native app | Native Places autocomplete, native Google map, onboarding, location detection, map data loading, directions client |
| `Yrdly-ng/yrdly` | Separate YRDLY web/marketing repository | No `components/location`, `lib/location`, or `app/map` runtime path was found in the inspected root structure; no direct Google Maps runtime dependency was established in this pass |

The core location implementation is in `yrdly-app` and `yrdly-mobile`. The separate `yrdly` repository should not be treated as the location backend merely because it is another YRDLY repository.

## Architecture family tree

```mermaid
flowchart TD
  GCP[Google Cloud project, billing, API enablement, keys]
  GCP --> JS[Maps JavaScript API]
  GCP --> PL[Places API Legacy / Places library]
  GCP --> GEO[Geocoding API]
  GCP --> DIR[Directions API]
  GCP --> AND[Maps SDK for Android]
  GCP --> IOS[Maps SDK for iOS]

  subgraph WEB[YRDLY Web - Next.js]
    WPROV[GoogleMapsProvider]
    WPLACE[usePlaces / LocationInput]
    WMAP[MapScreen]
    WPROXY[/api/maps proxy]
    WDIR[/api/directions routes]
  end

  subgraph MOB[YRDLY Mobile - Expo / React Native]
    MPLACE[GooglePlacesAutocomplete wrapper]
    MFORM[Onboarding and create forms]
    MMap[MapScreen / react-native-maps]
    MAPI[api client to app.yrdly.ng]
  end

  subgraph DB[Supabase - YRDLY BACKEND]
    AUTH[Supabase Auth]
    USERS[users]
    POSTS[posts]
    BIZ[businesses]
    EVENTS[events]
    WARDS[lga_wards]
    POSTGIS[PostGIS / nearby_presence]
  end

  JS --> WPROV
  PL --> WPLACE
  GEO --> WPROXY
  DIR --> WDIR
  AND --> MMap
  IOS --> MMap
  PL --> MPLACE
  GEO --> MAPI
  DIR --> MAPI

  WPLACE --> USERS
  WMAP --> POSTS
  WMAP --> BIZ
  WMAP --> EVENTS
  WMAP --> USERS
  WMAP --> WARDS
  WPROXY --> AUTH
  WPROXY --> DB
  WDIR --> AUTH
  WDIR --> DB

  MPLACE --> MFORM
  MFORM --> USERS
  MMap --> POSTS
  MMap --> BIZ
  MMap --> EVENTS
  MMap --> USERS
  MMap --> WARDS
  MAPI --> WPROXY
  MAPI --> WDIR
  DB --> POSTGIS
```

The diagram is a logical dependency map, not a claim that every client request traverses one shared proxy. Current direct and proxied paths are described below.

## Google services and credentials

| Google service / capability | Web usage | Mobile usage | Billing/API outage impact |
|---|---|---|---|
| Maps JavaScript API | `@vis.gl/react-google-maps` provider and `MapScreen` | Not used for native map rendering | Web map tiles, controls, markers and map JS functions can fail |
| Places API (Legacy) | Places library through Maps JS and `use-places-autocomplete` | `react-native-google-places-autocomplete`, `isNewPlacesAPI={false}` | Search suggestions and place details fail |
| Geocoding API | Reverse geocoding, map marker enrichment, directions destination fallback | Map address enrichment via web proxy; GPS reverse geocoding uses Nominatim in mobile location service | Address-to-coordinate and coordinate-to-address enrichment can fail |
| Directions API | Server-side Directions handlers | Mobile directions client calls web server routes | Route/ETA and traffic estimates fail |
| Maps SDK for Android | N/A | Native `react-native-maps` Google provider | Android native map tiles can fail |
| Maps SDK for iOS | N/A | Native map key configured; map screen uses `PROVIDER_GOOGLE` | Google-provider iOS map tiles can fail; screens using `PROVIDER_DEFAULT` may use platform default instead |

### Credential variables found in source

**Web**
- `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`: browser-visible Maps JavaScript / Places key.
- `GOOGLE_MAPS_SERVER_API_KEY`: server-only Maps proxy key.
- `GOOGLE_DIRECTIONS_API_KEY`: server-side Directions key used by the ETA route and directions handler configuration.

**Mobile**
- `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY`: public client key used by native Places autocomplete and fallback native SDK configuration.
- `GOOGLE_MAPS_ANDROID_API_KEY`: preferred Android native SDK key, falling back to the Expo public key.
- `GOOGLE_MAPS_IOS_API_KEY`: preferred iOS native SDK key, falling back to the Expo public key.
- `EXPO_PUBLIC_MAPS_PROXY_ENABLED`: build-time switch for the mobile Places proxy adapter.

The actual secret values and the Google Cloud project associated with each key were not inspected. Key names alone do not prove which Google Cloud project or billing account each key belongs to.

## Feature-by-feature trace

### 1. Signup and onboarding

#### Web
Files:
- `src/app/onboarding/profile/page.tsx`
- `src/hooks/use-places-autocomplete.ts`
- `src/components/providers/GoogleMapsProvider.tsx`

The web onboarding page searches local `wards.json`, `lgas.json`, and `states.json` datasets and merges those results with Google Places predictions. A local Ward/LGA/State result can be selected without a Google place ID. The local path can complete with State and LGA even if precise coordinates are absent.

**Web resilience: partial pass.** Onboarding has a non-Google administrative-area path. Do not assume all web location inputs share this fallback: `src/components/location/LocationInput.tsx` returns a skeleton while Places is not ready.

#### Mobile
Files:
- `src/app/(onboarding)/profile2.tsx`
- `src/components/location/PlacesAutocomplete.tsx`
- `src/lib/location/geocoding-service.ts`
- `src/data/states.json`
- `src/data/lgas.json`
- `src/data/wards.json`
- `src/data/lgas-with-wards.json`

The onboarding screen:
1. Displays `GooglePlacesAutocomplete`.
2. Requires the user to select a Places suggestion.
3. Requires selected place details to contain geometry coordinates.
4. Calls `resolveCoords(lat, lng)`.
5. Requires State, LGA, latitude and longitude before completing setup.
6. Saves `home_state`, `home_lga`, `home_ward`, `home_lat`, `home_lng`, and `home_location_geom`.

There is no local/manual State → LGA → Ward selector in this onboarding screen. Local location data exists in the mobile repository but is not used as a fallback here.

**Mobile signup blocker: confirmed by source.** If Places suggestions/details cannot be returned, users cannot satisfy the onboarding selection requirements. This is consistent with the reported inability of new mobile users to finish signup when Google billing/API calls are failing.

Additional mobile issue: `handleCompleteSetup` catches a profile-save error by logging it, but then still navigates to the tabs screen. The failure is not shown to the user and onboarding may be navigated away from without a confirmed successful profile write. This is separate from the Places blocker and should be fixed/tested with the fallback work.

### 2. Business creation
Mobile file:
- `src/app/businesses/create.tsx`

Uses `GooglePlacesAutocomplete`, fetches place details, stores `lat`/`lng`, and calls `resolveCoords` for State/LGA/Ward. It stores a structured location payload through `buildBusinessEditPayload`. Existing business records may contain JSON `location.address` or legacy string locations.

If Places is down, the mobile business address selection is impaired. The business form does not currently have a visible administrative-area fallback in the inspected code.

Web business creation persists the location JSONB through `src/hooks/use-posts.tsx`; the hook documents that the geopoint is supplied by the Places-backed location input. The shared web `LocationInput` blocks rendering while Places is not ready.

### 3. Event creation
Mobile files:
- `src/app/create-event.tsx`
- `src/components/events/CreateEventForm.tsx`

Uses the shared Places autocomplete component for the venue. Event records use the canonical `events` table fields `location_address`, `lat`, `lng`, `state`, `lga`, `ward`, and `location_geom`. Legacy event posts remain in `posts.event_location` / `posts.location`.

Google failure affects new venue selection and coordinate resolution; it does not delete existing event records.

The web event creation page `src/app/(app)/events/create/page.tsx` also uses the shared `LocationInput`, and therefore inherits its Places-readiness dependency.

### 4. Marketplace creation
Mobile file:
- `src/app/create-for-sale.tsx`

Uses the shared Places autocomplete component. Marketplace records are stored in `posts`, with structured JSON `location`, `state`, `lga`, `ward`, `lat`, `lng`, and `location_geom` fields available in the live schema. Older content may use JSON location shapes or lack coordinates.

The web marketplace create and edit pages (`src/app/(app)/marketplace/create/page.tsx` and `src/app/(app)/marketplace/edit/[itemId]/page.tsx`) use the same Places-backed `LocationInput`. The generic component currently returns a skeleton instead of a local fallback while the Places hook is not ready.

### 5. Maps and discovery

Web files:
- `src/app/(app)/map/page.tsx`
- `src/components/location/MapScreen.tsx`
- `src/lib/location/map-model.ts`
- `src/lib/location/map-location.ts`

Mobile files:
- `src/app/map.tsx`
- `src/lib/location/map-model.ts`
- `src/lib/location/map-location.ts`

Both map screens query Supabase for:
- Marketplace: `posts` where category is For Sale / Giveaway.
- Businesses: active `businesses`.
- Events: published `events` plus legacy Event posts.
- Friends: authenticated `/api/profiles/friend-locations` endpoint.

Map marker normalization validates coordinate pairs and supports multiple historical formats:
- `lat` / `lng`
- `latitude` / `longitude`
- `geopoint.latitude` / `geopoint.longitude`

Records with valid saved coordinates can be mapped without calling Google Geocoding. Records without coordinates may be enriched by address geocoding or approximated from `lga_wards` when administrative State/LGA/Ward values exist. Friend locations are handled separately and are not geocoded as public content.

**Critical distinction:** Google does not provide the YRDLY business/event/marketplace data. Supabase supplies those records. Google provides the map surface and some location-resolution/routing capabilities.

### 6. Friends and current location

- Browser geolocation on web and Expo Location on mobile obtain device coordinates without Google Places.
- The map updates the signed-in user's `current_location` in Supabase.
- Friend locations are loaded through the authenticated friend-location endpoint.
- The live `users` schema contains `share_location`, `current_location`, and `location_updated_at`.
- The database function `get_friends_locations` limits friend locations to users who opted into sharing and whose location was updated in the last 24 hours. The application map uses its authenticated API endpoint rather than assuming direct public access to this function.

GPS permission, GPS device services, Supabase writes, and Google reverse geocoding are separate dependencies.

### 7. Directions and ETA

- Web server route `src/app/api/directions/eta/route.ts` calls the Google Directions REST API and uses `GOOGLE_DIRECTIONS_API_KEY`.
- The shared directions service resolves a destination from Supabase records first, then geocodes only when a physical address exists but coordinates are missing.
- Mobile uses the web app API for route requests.

Directions require a working server-side Directions credential and API. Existing destination coordinates do not depend on Google, but route calculation does.

## Supabase database audit

Live project: `YRDLY BACKEND`, ref `yoiyqxtpmxnrrbqqidcs`. Status at audit time: `ACTIVE_HEALTHY`.

### Canonical location storage

| Table | Key fields |
|---|---|
| `users` | `home_state`, `home_lga`, `home_ward`, `home_lat`, `home_lng`, `home_location_geom`, `current_location`, `share_location`, `location_updated_at` |
| `businesses` | `location` JSONB, `state`, `lga`, `ward`, `lat`, `lng`, `location_geom`, `admin_location` JSONB |
| `posts` | `location` JSONB, `event_location` JSONB, `author_location` JSONB, `state`, `lga`, `ward`, `lat`, `lng`, `location_geom` |
| `events` | `location_address`, `state`, `lga`, `ward`, `lat`, `lng`, `location_geom` |
| `lga_wards` | `state`, `lga`, `ward`, `latitude`, `longitude` |

All five tables have RLS enabled.



### Location write triggers and reference-data size

The live `lga_wards` reference table contains **8,798 rows** at audit time.

The inspected location-related triggers do not automatically generate precise coordinates/geography:
- `trigger_set_business_location` fills `businesses.admin_location` from the owner's profile only when that JSONB field is null.
- `trigger_set_post_location` fills `posts.location` from the author's profile only when that JSONB field is null.
- `tr_auto_join_ward_community` automatically joins approved LGA communities whenever State and LGA are present; ward communities additionally require `home_ward`.
- No location trigger was found on `events` that derives `lat`/`lng` or `location_geom`.

Therefore, clients and/or explicit server workflows remain responsible for writing canonical coordinate and geography fields. The State/LGA-only mobile onboarding fallback is valid for onboarding and LGA-community membership, but it must not pretend it has an exact point. A Ward can be added when the user chooses one; the database trigger handles LGA membership with State + LGA alone.

### PostGIS and indexes

- PostGIS 3.3.7 is installed.
- `users.home_location_geom` has a GiST index.
- No GiST index was found on `businesses.location_geom`, `events.location_geom`, or `posts.location_geom` in the inspected public indexes.
- The location tables also have B-tree indexes for State/LGA/Ward or JSONB administrative-location expressions.

The absence of a GiST index does not prove a current defect because the map screens primarily filter by administrative areas and use client-side marker normalization. It does mean that true radius-based business/event/marketplace discovery should not be assumed to be spatially indexed today.

### Two discovery models currently coexist

**Administrative area ranking**
- `get_location_filtered_businesses`: same Ward, then same LGA, then same State, then other records.
- `get_location_filtered_posts`: same author Ward, then LGA, then State, then other records.

These functions rank by administrative labels; they do not calculate distance in metres.

**True geographic nearby people**
- `nearby_people` delegates to `private.query_nearby_people`.
- Uses PostGIS geography, `ST_DWithin`, and distance ordering.
- Enforces a 1–25 km radius.
- Requires the viewer to be authenticated, discoverable and Nearby-enabled.
- Presence rows expire after 30 minutes.

This PostGIS implementation is a strong foundation for expanding true nearby discovery to businesses, events and marketplace listings.

### Supabase branch state observed

The connected Supabase project reported:
- `main`: active/healthy.
- `qa/onboarding-clean-migrations`: active/healthy preview branch.
- `Staging`: `MIGRATIONS_FAILED`.

This branch state is not established as the cause of the current production Places failure. It must be kept in mind when choosing a QA database for location fallback testing.

## Proxy rollout: important discrepancies

Web proxy:
- `src/app/api/maps/[...path]/route.ts` authenticates the user, applies persistent rate limiting, validates allowed endpoints/parameters, uses `GOOGLE_MAPS_SERVER_API_KEY`, and bounds upstream calls.
- `src/lib/location/maps-proxy.ts` permits Places Legacy autocomplete/details and Geocoding REST endpoints.
- `NEXT_PUBLIC_MAPS_PROXY_ENABLED` controls proxy usage in web reverse geocoding.

Mobile Places:
- `src/components/location/PlacesAutocomplete.tsx` switches between direct public-key Places and the authenticated web proxy using `EXPO_PUBLIC_MAPS_PROXY_ENABLED`.
- When proxy mode is enabled, the component disables the input until a valid signed-in token is available.
- Proxy mode uses Places Legacy format (`isNewPlacesAPI={false}`).

**Discrepancy:** the web `use-places-autocomplete` hook still uses the Google Maps JavaScript Places library directly; it is not switched to the REST proxy by the feature flag. The proxy therefore does not currently centralize every web Places request.

**Mobile map geocoding:** `src/app/map.tsx` calls `/api/maps/geocode/json` through the app API client for address enrichment. This is distinct from the Places autocomplete feature flag.

The proxy rollout must be tested as three separate paths: web Places JavaScript, mobile Places REST, and map reverse-geocoding REST.

## Billing failure blast-radius matrix

| Dependency failure | Expected affected features | Expected unaffected capabilities |
|---|---|---|
| Places API / Places JS library | Web/mobile autocomplete, new address selection/details | Existing saved coordinates, GPS, Supabase record retrieval |
| Geocoding API | Reverse geocoding, unresolved address-to-coordinate map enrichment, destination fallback | Records with complete saved coordinates; State/LGA matching; GPS coordinates |
| Maps JavaScript API | Web map rendering and JS map functions; web Places JS initialization | Supabase records, local admin-area selectors, native mobile map |
| Maps SDK for Android | Android screens using Google native provider | Web map, Supabase data, local selectors; iOS behavior depends on provider |
| Maps SDK for iOS | iOS screens using `PROVIDER_GOOGLE` | Web map, Supabase data, local selectors; default-provider screens may use Apple Maps |
| Directions API | Route/ETA calculation | Existing addresses, saved coordinates, marker loading |
| Supabase database/Auth | Profile saves, business/event/post retrieval, location reference data, authenticated proxy | Google may still render a basemap, but YRDLY data workflows are impaired |
| Device location permission/services | GPS current-location acquisition | Manual administrative-area selection and saved profile locations |

These are dependency-based expectations, not live outage tests.

## Immediate mobile signup remediation

**P0: remove Google Places as a hard prerequisite for mobile onboarding.**

Recommended implementation:
1. Keep Google Places autocomplete as the preferred address search.
2. Add an explicit fallback selector: State → LGA → Ward, backed by the mobile local data files or a small, reliable reference query.
3. Permit a State + LGA selection to complete onboarding even when a precise street address/coordinate is unavailable. Do not fabricate a precise coordinate.
4. If a Ward centroid exists, store it as an explicitly approximate point; distinguish approximate coordinates from a verified venue address.
5. Save the same canonical profile fields: `home_state`, `home_lga`, `home_ward`, `home_lat`, `home_lng`, `home_location_geom`.
6. Make the profile save failure visible and do not navigate away as if onboarding succeeded.
7. Add automated tests with Places returning REQUEST_DENIED, zero results, network timeout, missing geometry, and Supabase location-reference failure.
8. Build an Android QA APK and test a clean install / new account without Google Places access.

Do not use a fabricated GPS position or a city-centre coordinate as a precise home address. If only administrative-area data is selected, preserve the area and leave precise coordinates null unless a known centroid is explicitly marked approximate.

## Recommended target architecture

YRDLY should own its canonical location data. Google should be a provider for optional address discovery, map presentation and routing—not the system of record.

- **Location contract:** shared typed model for address, State, LGA, Ward, latitude, longitude, coordinate precision/source and provider place ID.
- **Address lookup adapter:** one server-controlled Places integration where possible, with an explicit local administrative fallback.
- **Location persistence:** Supabase canonical columns and structured JSON retained during migration; progressively reduce legacy format variation.
- **Spatial discovery:** PostGIS functions for nearby businesses, events and marketplace listings; GiST indexes on geography columns after query-plan validation.
- **Map presentation:** Google Maps may remain the map renderer initially. Saved records and list results must remain available if map tiles fail.
- **Observability:** log provider status codes, API name, client platform, proxy/direct path and correlation ID—never log API keys or sensitive location payloads.
- **Graceful degradation:** show list results and an unavailable-map state when rendering fails; do not equate a Google error with a missing YRDLY record.

## Google Cloud Console verification checklist (not yet performed)

The account owner/operator must verify:
1. Which Google Cloud project owns each Maps key.
2. Which billing account is linked and whether it is active.
3. Whether Maps JavaScript API, Places API (Legacy), Geocoding API and Directions API are enabled on the relevant project.
4. Whether Maps SDK for Android and Maps SDK for iOS are enabled for the native keys.
5. Whether each key's API restrictions match the services actually called.
6. Android package restriction: `com.yrdly`, with the correct signing certificate SHA-1 for the installed build.
7. iOS bundle restriction: `com.yrdly`.
8. Web HTTP-referrer restrictions for the production and QA domains.
9. Quota exhaustion, daily request caps, payment profile status, and any project-level suspension.
10. Confirm the server key is server-only and never shipped to clients.

Do not rotate/revoke old keys until older released mobile binaries and active production deployments have been accounted for.

## Verification plan

| Test | Expected result |
|---|---|
| New mobile signup with Places working | Select a place, resolve area, save profile |
| New mobile signup with Places denied | Manual State/LGA/Ward selector completes onboarding |
| New mobile signup with no GPS permission | Manual selector still completes onboarding |
| Existing user opens profile | Saved home location remains visible |
| Create business with Google unavailable | Administrative fallback can save an approximate area or address without fake precision |
| Create event with Google unavailable | Same fallback contract; online events remain location-optional |
| Create marketplace listing with Google unavailable | Area selection remains possible; exact pickup point remains optional/explicit |
| Web onboarding with Google unavailable | Local ward/LGA/state suggestions still work |
| Web map with Maps JS unavailable | Show a clear map-unavailable state and retain list results where possible |
| Native map SDK unavailable | Report map-rendering issue separately from Supabase data failure |
| Existing records with saved coordinates | Marker normalization succeeds without geocoding |
| Record missing coordinates but has State/LGA/Ward | Approximate ward/LGA point can be resolved from `lga_wards` |
| Directions API unavailable | Route fails gracefully; destination record and address remain accessible |

## Audit limitations and next actions

- Google Cloud billing and API status remain unverified because the connected account did not expose Google Cloud billing controls.
- No production API key was read or changed.
- No database schema, data, RLS policy, or branch was modified during this audit.
- No client code was changed in this documentation PR.
- The separate `Yrdly-ng/yrdly` repository had no active location runtime path identified in the inspected root structure; its full history and every file were not exhaustively scanned.
- Full line-by-line inspection of every web/mobile form and live end-to-end outage testing remain follow-up work.

**Next engineering order:** (1) mobile onboarding fallback and save-error fix; (2) automated tests and QA APK; (3) web creation-flow fallback consistency; (4) Google Cloud billing/key verification; (5) PostGIS discovery/index design; (6) consolidate the shared location contract.
