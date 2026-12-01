import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { compileSource } from "../src/compiler.js";
import { errorMessage } from "../src/executed-module-graph.js";
import {
    headlessRealmHost,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";
import { runWindowProgramAsJavaScript } from "./self-checking-program.js";

test("application errors dispatch before engine creation with native cancellation and rejection timing", (t) => {
    const directory = resolve("artifacts/application-errors");
    mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, "worker.ts"), "self.close();");
    const source = `
        const worker = new Worker(new URL("./worker.ts", import.meta.url), {type:"module"});
        worker.terminate();
        let predicateCalls = 0;
        function counted(value:boolean):boolean { predicateCalls++; return value; }
        function hostFeature():boolean {
            const agent = navigator.userAgent;
            return /^optional-shell\\//i.test(agent);
        }
        const extension = (globalThis as {optionalHost?: {enabled?:boolean}}).optionalHost;
        if (extension?.enabled !== undefined) throw new Error("initial host extension absence");
        function unavailableOperation():void { eval("unsupported runtime script"); }
        function initializeFeature():void { if (!hostFeature()) return; unavailableOperation(); }
        interface Service { initialize():void; change(value:boolean):boolean; }
        const services:Service[] = [{
            initialize:initializeFeature,
            change:(value:boolean):boolean => { if (!hostFeature()) return counted(value); unavailableOperation(); return true; },
        }];
        services[0]!.initialize();
        if (services[0]!.change(false) || predicateCalls !== 1) throw new Error("predicate effects and stored return");
        let dynamicPredicateCalls = 0;
        function dynamicPredicate():boolean { dynamicPredicateCalls++; return dynamicPredicateCalls > 1; }
        if (dynamicPredicate() || dynamicPredicateCalls !== 1) throw new Error("declined predicate effects");
        if (!dynamicPredicate() || dynamicPredicateCalls !== 2) throw new Error("dynamic predicate result");
        const pattern = /a/g;
        if (!pattern.test("a") || pattern.test("a")) throw new Error("stored regex state");
        function documentAvailable(host: {document: Document | null}): boolean {
            return !!host.document && host.document === document;
        }
        if (!documentAvailable({document}) || documentAvailable({document:null})) throw new Error("document dependency");
        if (document !== globalThis.document || (document as unknown) === window) throw new Error("document identity");
        interface HostBridge { isDesktop: boolean; close(): void; }
        function hostAvailable(bridge: HostBridge | undefined): boolean {
            return bridge?.isDesktop === true;
        }
        const bridge = (globalThis as {externalHost?: HostBridge}).externalHost;
        if (hostAvailable(bridge)) throw new Error("absent host extension");
        if (!hostAvailable({isDesktop:true, close:():void => {}})) throw new Error("present host extension");
        let bridgeReads = 0;
        function readBridge(): {isDesktop:boolean} | undefined {
            bridgeReads++;
            return bridgeReads === 1 ? {isDesktop:true} : undefined;
        }
        if (readBridge()?.isDesktop !== true || bridgeReads !== 1) throw new Error("optional receiver evaluated once");
        let errors = 0;
        let recovered = 0;
        function onError(event: ErrorEvent): void {
            const target = event.target as unknown;
            if (!!target && target !== window && typeof (target as {tagName?: unknown}).tagName === "string") throw new Error("resource target");
            if (event.target !== window || event.message !== "failure" || !(event.error instanceof Error)) throw new Error("event payload");
            if (event.error.message !== "failure") throw new Error("error message");
            event.preventDefault();
            if (!event.defaultPrevented) throw new Error("cancellation");
            errors++;
        }
        interface Registry { identity<T>(value:T): T; onError(event: ErrorEvent): void; }
        const registry: Registry = { identity: <T>(value:T):T => value, onError: () => {} };
        registry.onError = onError;
        window.addEventListener("error", registry.onError);
        window.removeEventListener("error", registry.onError);
        window.addEventListener("error", registry.onError, {once:true});
        registry.onError = (_event: ErrorEvent): void => { throw new Error("replaced handler must not change registration"); };
        window.removeEventListener("error", registry.onError);
        window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
            if (errors !== 1 || recovered !== 1 || event.reason.message !== "rejected") throw new Error("rejection payload");
            // \`reason\` is \`any\`: the short circuit selects between strings.
            if ((event.reason && event.reason.message || String(event.reason) || "none") !== "rejected") throw new Error("reason text");
            event.preventDefault();
            globalThis.close();
        });
        queueMicrotask(() => { throw new Error("failure"); });
        async function reject(message: string): Promise<void> { throw new Error(message); }
        reject("handled").catch(() => {});
        const pending = reject("handled in microtask");
        queueMicrotask(() => { pending.catch(() => { recovered++; }); });
        reject("rejected");
    `;
    const entry = resolve(directory, "entry.ts");
    writeFileSync(entry, source);
    const result = compileSource(source, { fileName: entry });
    assert.ok(result.manifest.features.includes("platform:window"));
    assert.match(result.cpp, /window_on_application_error/);
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    writeFileSync(resolve(directory, "program.hpp"), result.cpp);
    runGeneratedProgram(
        tools,
        "application-errors",
        `
        #define main generated_main
        #include "program.hpp"
        #undef main
        #include <bblite/pal_application_errors.hpp>
        #include <sstream>
        #include <cassert>
        namespace bbl::pal {
            Engine document;
            ApplicationErrors* errors = nullptr;
            Engine& window_document_engine() { return document; }
            const void* window_document_identity() { static const bool identity = true; return &identity; }
            bool window_on_application_error(bool rejection, std::uint64_t id, ApplicationErrors::Callback callback, bool once, ListenerLeasePtr lease) { return errors->add(rejection, id, std::move(callback), once, std::move(lease)); }
            void window_off_application_error(bool rejection, std::uint64_t id) { errors->remove(rejection, id); }
            int run_window_application(WorkerEntry initialize, EngineOptions) {
                const js::RealmScope scope;
                EventLoop loop;
                WorkerRealm realm(loop);
                ApplicationErrors handlers(loop, document);
                errors = &handlers;
                loop.set_timeout([&] { std::cerr << "application did not finish"; loop.close(); }, 100);
                loop.run([&] { initialize(realm); });
                errors = nullptr;
                return 0;
            }
        }
        int main() {
            std::ostringstream reports;
            auto* original = std::cerr.rdbuf(reports.rdbuf());
            const int result = generated_main();
            std::cerr.rdbuf(original);
            assert(result == 0);
            if (!reports.str().empty()) { std::cerr << reports.str(); return 1; }
            {
                const bbl::js::RealmScope scope;
                bbl::pal::EventLoop loop;
                bbl::Engine owner;
                bbl::pal::ApplicationErrors handlers(loop, owner);
                int calls = 0;
                handlers.add(false, 1, [&](bbl::pal::ApplicationErrorEvent& event) {
                    ++calls;
                    event.prevent_default();
                    throw std::runtime_error("listener failure");
                }, true);
                std::cerr.rdbuf(reports.rdbuf());
                loop.run([&] {
                    loop.post([] { throw std::runtime_error("second error"); });
                    loop.post([&] { loop.close(); });
                    throw std::runtime_error("first error");
                });
                std::cerr.rdbuf(original);
                assert(calls == 1);
                assert(reports.str() == "Uncaught application error: listener failure\\nUncaught application error: second error\\n");
            }
        }
    `,
        {
            flags: [
                "/DBBLITE_WORKERS=1",
                "/DBBLITE_OFFSCREEN_SURFACES=1",
                "/DBBLITE_HAS_UI=1",
            ],
            timeoutMs: 10000,
        },
    );
});

test("a capture run ends at once, failing, at an uncaught application error", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    // The program runs itself as a capture run: an error escapes a task
    // while a timer would keep the page open for a minute.
    runGeneratedProgram(
        tools,
        "capture-run-uncaught-error",
        `#include <bblite/pal_application_errors.hpp>
#include <cassert>
#include <chrono>
#include <cstdlib>
#include <stdexcept>
#include <string>
int main(int argc, char** argv) {
    if (argc > 1) {
        const bbl::js::RealmScope scope;
        bbl::pal::EventLoop loop;
        bbl::Engine owner;
        bbl::pal::ApplicationErrors handlers(loop, owner);
        loop.set_timeout([&] { loop.close(); }, 60000);
        loop.run([&] { loop.post([] { throw std::runtime_error("capture failure"); }); });
        return 0;
    }
    const auto start = std::chrono::steady_clock::now();
    const std::string command =
        std::string("set BBLITE_SCREENSHOT=capture.png&& \\"") + argv[0] + "\\" capture 2>nul";
    const int status = std::system(command.c_str());
    assert(status == 1);
    assert(std::chrono::steady_clock::now() - start < std::chrono::seconds(20));
}
`,
        {
            flags: ["/DBBLITE_WORKERS=1", "/DBBLITE_HAS_UI=1"],
            timeoutMs: 60000,
        },
    );
});

test("generated main reports every escaping value through the application reporter", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const result = compileSource(`
        const values: number[] = [1, 2, 3];
        let total = 0;
        for (let i = 0; i < values.length; i++) total += values[i]!;
        if (total !== 6) throw new Error("total");
    `);
    assert.match(
        result.cpp,
        /\} catch \(\.\.\.\) \{\s*return bbl::report_uncaught_error\(std::current_exception\(\)\);/,
    );
    runGeneratedProgram(
        tools,
        "uncaught-error-report",
        `#define main generated_main
${result.cpp}
#undef main
#include <cassert>
#include <sstream>
#include <stdexcept>
int main() {
    assert(generated_main() == 0);
    std::ostringstream reports;
    auto* original = std::cerr.rdbuf(reports.rdbuf());
    const int standard = bbl::report_uncaught_error(std::make_exception_ptr(std::runtime_error("failure")));
    const int other = bbl::report_uncaught_error(std::make_exception_ptr(42));
    std::cerr.rdbuf(original);
    assert(standard == 1 && other == 1);
    assert(reports.str() == "Uncaught application error: failure\\nUncaught application error: Unknown native exception\\n");
}
`,
        { timeoutMs: 10000 },
    );
});

test("an escaping callback reads an error or rejection event as JavaScript does once the dispatch ends", async (t) => {
    // Each listener defers its reads past the dispatch; a later listener of
    // the same dispatch cancels the event, which the deferred reads see. The
    // queued microtask takes the application realm.
    const source = `
        queueMicrotask(() => {});
        const seen: string[] = [];
        let cancelLater = (): void => {};
        function onError(event: ErrorEvent): void {
            seen.push("during " + String(event.currentTarget === window));
            setTimeout(() => {
                seen.push(
                    "error " + event.message + " " + String(event.defaultPrevented) +
                        " " + String(event.currentTarget === null) + " " + String(event.target === window),
                );
            }, 0);
            cancelLater = () => event.preventDefault();
        }
        window.addEventListener("error", onError);
        window.addEventListener("error", (event: ErrorEvent) => event.preventDefault());
        window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
            setTimeout(() => {
                seen.push(
                    "rejection " + event.reason.message + " " + String(event.defaultPrevented) +
                        " " + String(event.currentTarget === null),
                );
            }, 0);
        });
        window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => event.preventDefault());
        setTimeout(() => { throw new Error("failure"); }, 0);
        async function reject(): Promise<void> { throw new Error("rejected"); }
        reject();
        setTimeout(() => {
            setTimeout(() => {
                cancelLater();
                const expected = [
                    "during true",
                    "error failure true true true",
                    "rejection rejected true true",
                ].join();
                if (seen.sort().join() !== expected) throw new Error(seen.join());
                globalThis.close();
            }, 0);
        }, 0);
    `;
    await runAsJavaScript(source);
    const result = compileSource(source, {
        fileName: "test/escaping-error-events.ts",
    });
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    runGeneratedProgram(
        tools,
        "application-errors/escaping-events",
        result.cpp + headlessRealmHost({ errors: true }),
        {
            flags: ["/DBBLITE_WORKERS=1", "/DBBLITE_HAS_UI=1"],
            timeoutMs: 10000,
            expectedOutput: "",
        },
    );
});

/**
 * Runs a Window program as JavaScript, on a browser-like window (Node's
 * EventTarget): an error a timer throws and an unhandled rejection dispatch
 * their events on it, and one no listener cancels fails the run.
 */
async function runAsJavaScript(source: string): Promise<void> {
    const window = new EventTarget();
    class ErrorEvent extends Event {
        public constructor(
            type: string,
            public readonly error: unknown,
            public readonly message: string,
        ) {
            super(type, { cancelable: true });
        }
    }
    class PromiseRejectionEvent extends Event {
        public constructor(
            type: string,
            public readonly reason: unknown,
        ) {
            super(type, { cancelable: true });
        }
    }
    const failures: string[] = [];
    const report = (event: Event, text: string): void => {
        if (window.dispatchEvent(event)) failures.push(text);
    };
    const onRejection = (reason: unknown): void =>
        report(
            new PromiseRejectionEvent("unhandledrejection", reason),
            String(reason),
        );
    // The test runner fails a run on an unhandled rejection; the program's
    // own are its Window's while it runs.
    const runnerListeners = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", onRejection);
    try {
        await runWindowProgramAsJavaScript(
            source,
            { window },
            failures,
            (error) => {
                // The program's Error is its own realm's.
                const message = errorMessage(error);
                report(new ErrorEvent("error", error, message), message);
            },
        );
    } finally {
        process.off("unhandledRejection", onRejection);
        for (const listener of runnerListeners)
            process.on("unhandledRejection", listener);
    }
}
