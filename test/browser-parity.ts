import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { basename, join } from "node:path";
import type { Page } from "playwright-core";
import {
    transpileForBrowser,
    withBrowserPage,
} from "../src/browser-harness.js";

/** A page whose module is `program`'s index.ts, each of its files transpiled as it is asked for. */
function programServer(program: string): Server {
    return createServer((request, response) => {
        const path = new URL(request.url ?? "/", "http://page").pathname;
        if (!path.endsWith(".js")) {
            response.writeHead(200, { "Content-Type": "text/html" });
            response.end(
                '<!doctype html><html lang="en"><body><script type="module" src="/index.js"></script></body></html>',
            );
            return;
        }
        const name = `${basename(path, ".js")}.ts`;
        response.writeHead(200, { "Content-Type": "text/javascript" });
        response.end(
            transpileForBrowser(
                readFileSync(join(program, name), "utf8"),
                name,
            ),
        );
    });
}

/** What the program of a directory leaves in its `#log` in Chromium, driven by `drive`. */
export function browserLog(
    program: string,
    drive: (page: Page) => Promise<void> = () => Promise.resolve(),
): Promise<string> {
    return withBrowserPage(
        programServer(program),
        { serverName: "browser parity server", headless: true },
        async (page, origin) => {
            const errors: string[] = [];
            page.on("pageerror", (error) => errors.push(error.message));
            await page.goto(origin);
            await drive(page);
            const text = await page
                .locator("#log")
                .textContent({ timeout: 20_000 })
                .catch((error: unknown) => {
                    throw new Error(
                        `The page logged nothing. ${errors.join(" ")}`,
                        { cause: error },
                    );
                });
            return text ?? "";
        },
    );
}

/**
 * Plays a gesture file on a Chromium page: per line, `click <x> <y>`, `drag <x> <y> <x> <y>`,
 * `key <code>` or a held key's `down <code>` and `up <code>`.
 */
export async function playGestures(
    page: Page,
    gestures: string,
): Promise<void> {
    for (const line of gestures.trim().split("\n")) {
        const [gesture, ...values] = line.trim().split(" ");
        const [x, y, endX, endY] = values.map(Number);
        if (gesture === "click") await page.mouse.click(x!, y!);
        else if (gesture === "drag") {
            await page.mouse.move(x!, y!);
            await page.mouse.down();
            await page.mouse.move(endX!, endY!);
            await page.mouse.up();
        } else if (gesture === "key") await page.keyboard.press(values[0]!);
        else if (gesture === "down") await page.keyboard.down(values[0]!);
        else if (gesture === "up") await page.keyboard.up(values[0]!);
        else throw new Error(`Unknown gesture '${line}'.`);
    }
}
