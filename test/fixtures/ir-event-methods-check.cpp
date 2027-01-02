// The methods of the events no DOM path carries, on the objects their listeners are given:
// a worker's error, and a request's failure as it crosses its transaction.
#include <bblite/pal_window_realm.hpp>

#include <bblite/ir_indexed_db.hpp>
#include <bblite/ir_web.hpp>
#include <bblite/ir_worker.hpp>

#include <cassert>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

namespace {

using namespace bbl;
using namespace bbl::ir;

template <typename Run> [[nodiscard]] Value listener(Run run) {
    return Value(Function(js::make_closure(std::tuple{std::move(run)},
                                           [](auto& environment, Value, Args arguments) -> Value {
                                               std::get<0>(environment)(argument(arguments, 0));
                                               return Value();
                                           })));
}

void failing_module(pal::WorkerRealm&) { throw std::runtime_error("startup failure"); }

/** Runs `add` on a worker that fails to start and gives what the realm wrote of its error. */
template <typename Add> [[nodiscard]] std::string uncaught_worker_error(Add add) {
    std::ostringstream written;
    auto* const previous = std::cerr.rdbuf(written.rdbuf());
    pal::EventLoop loop;
    pal::WorkerRealm realm(loop);
    loop.run([&] {
        add(create_worker(&failing_module));
        // The worker's end is the realm's: nothing else keeps the loop.
        loop.set_timeout([&] { loop.close(); }, 500);
    });
    std::cerr.rdbuf(previous);
    return written.str();
}

void check_worker_errors() {
    std::vector<std::string> seen;
    Value kept;
    const auto prevented = uncaught_worker_error([&](const Value& worker) {
        add_worker_error_listener(
            worker, listener([&, worker](const Value& event) {
                seen.push_back(to_string(get(event, "type")) + to_string(get(event, "message")));
                assert(get(event, "target") == worker);
                const Value path = call_named_method(event, "composedPath");
                assert(array_of(path).size() == 1 && array_of(path)[0] == worker);
                call_event_method(event, "preventDefault");
                call_event_method(event, "stopImmediatePropagation");
                kept = event;
            }));
        add_worker_error_listener(worker,
                                  listener([&](const Value&) { seen.push_back("second"); }));
    });
    assert(prevented.empty());
    assert((seen == std::vector<std::string>{"errorstartup failure"}));
    // Past its dispatch, an event has no path, and its methods do nothing.
    assert(array_of(call_named_method(kept, "composedPath")).empty());
    call_event_method(kept, "stopPropagation");
    // Its methods are the class's: called on another object, they refuse it.
    try {
        static_cast<void>(call(get(kept, "preventDefault"), make_literal(), Args{}));
        assert(false);
    } catch (const js::NamedError& error) {
        assert(error.name == "TypeError");
    }
    const auto uncaught = uncaught_worker_error([&](const Value& worker) {
        add_worker_error_listener(worker, listener([&](const Value& event) {
                                      call_event_method(event, "stopPropagation");
                                  }));
        add_worker_error_listener(worker, listener([&](const Value&) { seen.push_back("after"); }));
    });
    assert(uncaught.find("startup failure") != std::string::npos);
    assert(seen.back() == "after");
}

/** What a failed request's handlers do to its transaction: `on_request` and `on_transaction` are its error handlers. */
struct Settled {
    bool aborted = false;
    std::string error;
    std::vector<std::string> seen;
};
template <typename OnRequest, typename OnTransaction>
[[nodiscard]] Settled settle_failure(OnRequest on_request, OnTransaction on_transaction) {
    Settled result;
    pal::EventLoop loop;
    loop.on_error([&](std::exception_ptr) { result.seen.push_back("thrown"); });
    loop.run([&] {
        const auto transaction = js::make_gc_shared<js::detail::IdbTransactionState>();
        js::detail::IdbRequestState request;
        const Value transaction_object = make_literal();
        const Value request_object = make_literal();
        const auto put = [](const Value& object, std::string_view key, Value value) {
            PropertyCache cache;
            set(object, key, value, cache);
        };
        put(request_object, "transaction", transaction_object);
        put(request_object, "onerror", listener([&](const Value& event) {
                assert(get(event, "target") == request_object);
                const Value path = call_named_method(event, "composedPath");
                assert(array_of(path).size() == 2 && array_of(path)[1] == transaction_object);
                put(request_object, "event", event);
                result.seen.push_back("request");
                on_request(event);
            }));
        put(transaction_object, "onerror", listener([&](const Value& event) {
                assert(event == get(request_object, "event"));
                result.seen.push_back("transaction");
                on_transaction(event);
            }));
        request.onerror = js::make_closure(
            std::tuple{request_object}, [](auto& environment, const js::IdbEvent& event) {
                ir::detail::idb_fire(std::get<0>(environment), "onerror", event);
            });
        transaction->onerror = js::make_closure(
            std::tuple{transaction_object}, [](auto& environment, const js::IdbEvent& event) {
                ir::detail::idb_fire(std::get<0>(environment), "onerror", event);
            });
        js::detail::IdbTransactionState::settle(
            transaction, request, [] { throw js::NamedError("ConstraintError", "exists"); });
        result.aborted = transaction->finished;
        if (transaction->error)
            result.error = to_string(get(caught(*transaction->error), "name"));
        loop.close();
    });
    return result;
}

void check_request_failures() {
    const auto nothing = [](const Value&) {};
    const auto prevent = [](const Value& event) { call_event_method(event, "preventDefault"); };
    const auto stop = [](const Value& event) { call_event_method(event, "stopPropagation"); };
    const auto fail = [](const Value&) { throw js::NamedError("RangeError", "handler"); };
    using Seen = std::vector<std::string>;
    const auto unhandled = settle_failure(nothing, nothing);
    assert(unhandled.aborted && unhandled.error == "ConstraintError");
    assert((unhandled.seen == Seen{"request", "transaction"}));
    assert(!settle_failure(prevent, nothing).aborted);
    assert(!settle_failure(nothing, prevent).aborted);
    const auto stopped = settle_failure(stop, prevent);
    assert(stopped.aborted && stopped.seen == Seen{"request"});
    const auto threw = settle_failure(prevent, fail);
    assert(threw.aborted && threw.error == "AbortError");
    assert((threw.seen == Seen{"request", "transaction", "thrown"}));
}

} // namespace

int main() {
    const js::RealmScope realm;
    check_worker_errors();
    check_request_failures();
    std::cout << "ok\n";
    return 0;
}
