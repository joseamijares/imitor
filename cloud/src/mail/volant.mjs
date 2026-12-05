// Server-side transport. Volant owns the published templates, sender and delivery policy.
import { RUN_TITLES, short } from "./templates.mjs";

const DEFAULT_URL = "https://volant.jamaklab.com";

function payload(kind, args) {
  const { to, key, url } = args;
  const common = { to, locale: "en", idempotencyKey: key };
  if (kind === "waitlist") {
    // Only called after the unique waitlist insert. The notice carries no subscriber identifier.
    if (typeof args.eventId !== "string" || args.eventId.length !== 36 || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(args.eventId)) throw new Error("Invalid waitlist event ID");
    return { to, locale: "en", idempotencyKey: `waitlist/${args.eventId}`, template: "imitor.waitlist_operator", vars: {} };
  }
  const project = short(args.project?.name) || "Imitor";
  const actor = short(args.actor?.name) || short(args.actor?.email) || "A project owner";
  if (kind === "invitation") {
    return { ...common, template: "imitor.invitation", vars: { project, actor, role: args.role === "owner" ? "owner" : "member", url } };
  }
  if (kind === "accessKey") {
    return { ...common, template: args.revoked ? "imitor.access_key_revoked" : "imitor.access_key_created", vars: { project, actor, key_name: short(args.keyName) || "unnamed", url } };
  }
  if (kind !== "runProblems") throw new Error("Unknown Volant template");
  const run = args.run || {};
  const count = Math.max(1, Number(args.count) || 0);
  const titles = [...new Set((args.titles || []).map(short).filter(Boolean))].slice(0, RUN_TITLES);
  return {
    ...common, template: "imitor.run_problems", projectUnsubscribeUrl: args.unsubscribeUrl,
    vars: { project, run: short(run.title) || short(run.branch) || "Untitled run", branch: short(run.branch), commit: short(run.commit).slice(0, 12), count, problems: titles.join("\n"), url },
  };
}

export function volantTransport({ apiKey, baseUrl = DEFAULT_URL, fetch = globalThis.fetch }) {
  const base = new URL(baseUrl);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") throw new Error("VOLANT_URL must be an HTTPS origin.");
  return {
    async sendTemplate(kind, args) {
      let body;
      try {
        body = JSON.stringify(payload(kind, args));
      } catch {
        return { ok: false, error: "Invalid Volant message" };
      }
      try {
        const res = await fetch(new URL("/api/v1/send", base), {
          method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body, redirect: "error", signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return { ok: false, status: res.status, error: "Volant rejected the request" };
        const data = await res.json();
        if (typeof data.id !== "string" || !data.id || !["sent", "suppressed"].includes(data.status)) return { ok: false, status: res.status, error: "Invalid Volant receipt" };
        return { ok: true, id: data.id, suppressed: data.status === "suppressed" };
      } catch {
        return { ok: false, error: "Volant request failed" };
      }
    },
  };
}
