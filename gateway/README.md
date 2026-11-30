# Gateway

The public entry point on port 3000. Serves the built web app, forwards `/api` calls, reports health/module availability, and aggregates independent service data for Home. Runs even when an upstream service is temporarily unavailable.
