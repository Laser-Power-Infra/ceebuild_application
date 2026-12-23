import net from 'node:net';

/**
 * Server logs 23-12-2026: "[db] connect retry 1/4: " with an empty message and "[file store] Neon not reachable
 * (ETIMEDOUT)". Node tries each address of a host for only 250 ms (autoSelectFamilyAttemptTimeout); from the factory
 * internet link a TCP connect to Neon (Singapore / US) can take longer, so every address "times out" and Node throws an
 * AggregateError (code ETIMEDOUT, empty message). 3 s per address. Imported once by the DB pools.
 */
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function' && net.getDefaultAutoSelectFamilyAttemptTimeout() < 3000) {
  net.setDefaultAutoSelectFamilyAttemptTimeout(Number(process.env.NET_ATTEMPT_MS) || 3000);
}
