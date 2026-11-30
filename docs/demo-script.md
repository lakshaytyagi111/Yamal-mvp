# MVP demo

1. Start the stack with `docker compose up --build` and open `http://localhost:3000`.
2. Select the **Rakesh · ABC Industries** example and press **Process**.
3. Check that the review shows Rakesh, ABC Industries, quantity 500, and a follow-up on the next Monday. Value and product remain missing unless the transcript mentions them.
4. Confirm any amber fields, then press **Save**.
5. Verify the interaction in Customers, the deal in Deals, and the task in Follow-ups. Download its calendar event from the Follow-ups list.
6. Restart with `docker compose restart` and verify the saved records remain.
