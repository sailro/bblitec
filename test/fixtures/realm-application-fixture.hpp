// The window application a fixture's generated `main` runs: an application
// realm on one event loop, without a window. Loop errors and unhandled
// rejections fail the run unless FIXTURE_APPLICATION_ERRORS is defined
// first, which registers the window's error listeners on an
// ApplicationErrors over the loop (it reports what none handles).
// FIXTURE_APPLICATION_TIMEOUT_MS closes the loop after that long, reporting
// "application did not finish" on stderr. FIXTURE_DEVICE_PIXEL_RATIO gives
// the realm a Window's devicePixelRatio. FIXTURE_APPLICATION_READY is
// the host input, a task after the entry's, which then closes the realm: the program does not.
// FIXTURE_APPLICATION_CLOSED runs once the loop closed, while the entry's bindings live.
// FIXTURE_HOST_SERVICES is the realm's HostServices.
#include <bblite/pal_window_realm.hpp>
#include <bblite/pal_worker.hpp>
#ifdef FIXTURE_APPLICATION_ERRORS
#include <bblite/pal_application_errors.hpp>
#endif
#ifdef FIXTURE_APPLICATION_TIMEOUT_MS
#include <iostream>
#endif

namespace bbl::pal {
#ifdef FIXTURE_APPLICATION_ERRORS
/** An error none prevents asks whether the run captures. */
std::string environment_variable(const char*) { return {}; }
inline ApplicationErrors* fixture_application_errors = nullptr;
bool window_on_application_error(bool rejection, std::uint64_t identity,
                                 ApplicationErrors::Callback callback, bool once,
                                 ListenerLeasePtr lease) {
    return fixture_application_errors->add(rejection, identity, std::move(callback), once,
                                           std::move(lease));
}
#endif
int run_window_application(WorkerEntry initialize, EngineOptions) {
    const js::RealmScope scope;
    EventLoop loop;
#ifdef FIXTURE_HOST_SERVICES
    WorkerRealm realm(loop, "", FIXTURE_HOST_SERVICES);
#else
    WorkerRealm realm(loop);
#endif
#ifdef FIXTURE_DEVICE_PIXEL_RATIO
    realm.provide_host_accessor(HostAccessor::device_pixel_ratio,
                                [] { return double{FIXTURE_DEVICE_PIXEL_RATIO}; });
#endif
#ifdef FIXTURE_APPLICATION_ERRORS
    ApplicationErrors handlers(loop, window_document_engine());
    fixture_application_errors = &handlers;
#else
    loop.on_error([](std::exception_ptr error) { std::rethrow_exception(error); });
    loop.on_unhandled_rejection([](std::exception_ptr error) { std::rethrow_exception(error); });
#endif
#ifdef FIXTURE_APPLICATION_TIMEOUT_MS
    loop.set_timeout(
        [&] {
            std::cerr << "application did not finish";
            loop.close();
        },
        FIXTURE_APPLICATION_TIMEOUT_MS);
#endif
#ifdef FIXTURE_APPLICATION_READY
    bool driven = false;
    loop.run([&] {
        initialize(realm);
        loop.post([&] {
            FIXTURE_APPLICATION_READY();
            driven = true;
            loop.close();
        });
    });
    if (!driven)
        throw std::logic_error("The page closed before its host input.");
#else
    loop.run([&] { initialize(realm); });
#endif
#ifdef FIXTURE_APPLICATION_CLOSED
    FIXTURE_APPLICATION_CLOSED();
#endif
#ifdef FIXTURE_APPLICATION_ERRORS
    fixture_application_errors = nullptr;
#endif
    return 0;
}
} // namespace bbl::pal
