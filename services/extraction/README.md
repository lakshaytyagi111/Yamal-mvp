# Extraction service

Rule-based, stateless extraction API. Runs independently with `npm run dev --workspace @yamal/extraction`; accepts `POST /extract` and supports optional `today` and `timezone` fields. Relative dates are interpreted in the provided local calendar date (default: current date in Asia/Kolkata). Parsing is best effort, and ambiguous inputs are marked `check`.
