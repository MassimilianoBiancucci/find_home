# Principles: experience first

find_home is a high-performance personal app: one user, one server, both on the same machine. It is not a website to
publish. Nobody else shares the database, and a request costs a few milliseconds. Decisions about the interface and the
endpoints behind it start from that.

## 1. The interface reacts to every input

**Rule.** A view follows the user's input as it happens: each character typed, each slider moved, each toggle. No submit
button, no Enter to apply. What the browser already holds is filtered and sorted there; the rest is asked to the backend as
the user types. The earlier content stays on screen until the new one arrives, and an older answer never replaces a newer one.

**Why.** The app is for triage: hundreds of homes, many small questions. Waiting, or guessing whether a search ran,
breaks the flow. The usual reasons to hold back (server load, many users, slow networks) do not exist here.

**Bad.** The Candidates search ran on Enter only and reloaded the whole list from the server, one second or more each time (`a4f78be`).

**Good.** [`candidate-search.ts`](../../frontend/src/app/pages/candidate-search.ts): the list follows each character from
the loaded homes, while the suggestions ask the server about every listing.

**Enforced by.** [`candidate-search.spec.ts`](../../frontend/src/app/pages/candidate-search.spec.ts) for the search; review for the rest.

## 2. Use the backend and the data freely

**Rule.** Between a simpler or lighter solution and a better experience, choose the experience. Load whole lists, precompute,
call local endpoints often, show counts, previews and suggestions from all the data. Optimise what the user waits for, not
the number of requests or the bytes. Do not add pagination, long debounces, sampling or caching layers for a scale this app does not have.

**Why.** Server time on the user's own machine is free; their attention is not.

**Limits.** This is about local work. Calls to outside services stay deliberate: provider quotas and prices
([providers.md](../documentation/providers.md)) and the listing sites' limits hold, and a paid or counted call is shown before it is made.

**Bad.** Holding back suggestions, or making them wait for a pause of half a second, to save requests to `127.0.0.1`.

**Good.** `GET /api/listings/search` scans every listing on each change of the text.

**Enforced by.** Review.
