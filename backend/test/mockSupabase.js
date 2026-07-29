// test/mockSupabase.js
//
// There's no data-access layer in this codebase — every route calls the
// Supabase JS client's chainable Postgrest builder directly
// (`.from().select().eq().single()`, etc). This fakes that chain: every
// method returns the same object (so any chain length/order works), and
// the object is itself thenable (mirrors the real supabase-js builder,
// which resolves without a terminal `.then()`).
const CHAIN_METHODS = [
  "from", "select", "insert", "update", "upsert", "delete",
  "eq", "neq", "in", "lte", "gte", "lt", "gt", "order", "limit", "range",
  "single", "maybeSingle",
];

function createChainable(result) {
  const chain = { then: (resolve, reject) => Promise.resolve(result).then(resolve, reject) };
  for (const m of CHAIN_METHODS) chain[m] = jest.fn(() => chain);
  return chain;
}

// Queue-based: each `.from(...)` call consumes the next queued result, in
// the order the route actually issues its queries. Most routes only ever
// chain 1-2 `.from()` calls, so queuing in call order is easy to reason
// about from the test itself.
function makeSupabaseMock() {
  const queue = [];
  const client = {
    from: jest.fn(() => createChainable(queue.length ? queue.shift() : { data: null, error: null })),
    rpc: jest.fn(() => createChainable(queue.length ? queue.shift() : { data: null, error: null })),
  };
  return {
    client,
    queueResult: (result) => queue.push(result),
  };
}

module.exports = { makeSupabaseMock };
