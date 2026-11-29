# Business Model (proposal — no payments are implemented)

* **Individuals:** free core checks; awareness content. (No subscription or payment flow exists in this version.)
* **Institutions (B2B/B2G):** banks, telecom operators and public-awareness programmes license the API/on-premise
  deployment for customer-facing fraud checks; data stays in the institution's infrastructure.
* **Integration services:** deployment, Arabic-dialect tuning, calibration on partner data under data-sharing agreements.
* **Costs:** CPU inference by default (GPU optional), PostgreSQL/Redis/object storage; no per-request third-party fees.
* **Risks:** detector generalisation, regulatory approvals, false positives harming trust — mitigated by abstention,
  transparent measures and human-in-the-loop verification.
