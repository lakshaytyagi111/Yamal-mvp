# Interaction service

Owns interaction history and orchestrates review confirmation across Customer, Deal, and Follow-up services. Preview is read-only. Confirm requests require an idempotency key and compensate records created by the failed save attempt.
