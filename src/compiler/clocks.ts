/** What `Date.now()` returns: the wall clock in epoch milliseconds. */
export const EPOCH_MILLISECONDS_CPP = "bbl::js::epoch_milliseconds()";

/** What `performance.now()` returns: the monotonic clock in milliseconds since the time origin. */
export const PERFORMANCE_MILLISECONDS_CPP =
    "bbl::pal::performance_milliseconds()";

/** What `performance.timeOrigin` reads: the epoch time of that clock's zero. */
export const PERFORMANCE_TIME_ORIGIN_CPP =
    "bbl::pal::performance_time_origin()";
