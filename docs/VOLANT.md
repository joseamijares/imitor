# Imitor Cloud email

In production, set the server-only `VOLANT_API_KEY` from the Imitor sender
and `PUBLIC_URL=https://app.imitor.dev`. The default Volant origin is
`https://volant.jamaklab.com`. Self-hosters who already use direct Resend
can continue to use their existing credentials when the Volant key is unset.
A separate Volant installation needs its own sender key, published templates
and registration for its own membership URL before enabling member alerts.

The initial English and Spanish templates are in
[`cloud/mail/volant-templates.json`](../cloud/mail/volant-templates.json).
On first setup, submit each entry to Volant's authenticated
`POST /api/v1/templates` and publish the pending versions in its Inbox.
Later copy changes can be published directly in Volant. Imitor currently
requests English for all four notices.

Run alerts use one opaque unsubscribe token per project membership. Volant
uses the same URL for the visible link and one-click mail headers. Imitor
shows a confirmation page on GET and disables alerts on POST. A suppression
is audited as `mail.suppressed`. A provider error is audited as `mail.fail`.
Neither condition retries through direct Resend.

The pricing form keeps its addresses in Imitor. When `WAITLIST_NOTIFY_TO`
is configured, only the operator receives a notice that the list grew.
