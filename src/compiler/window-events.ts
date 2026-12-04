import type { LoweringServices } from "./lowering-services.js";
import { deploymentUrl, type DeploymentOptions } from "./deployment.js";
import { stringLiteral } from "../cpp-literals.js";

/** What the run-time location reads: the deployment and the page's first search. */
type RuntimeLocationOptions = Pick<
    LoweringServices["options"],
    "initialSearch" | "search"
> &
    DeploymentOptions;

/** The live query, read at run time from the realm host's location. */
export function runtimeLocationSearchCpp(
    options: RuntimeLocationOptions,
): string {
    return `bbl::pal::window_location_search(${stringLiteral(options.initialSearch ?? options.search)})`;
}

/** The document's href at run time: the deployment URL with the live query. */
export function runtimeLocationHrefCpp(
    options: RuntimeLocationOptions,
): string {
    return `(std::string(${stringLiteral(deploymentUrl(options).href)}) + ${runtimeLocationSearchCpp(options)})`;
}

/** The engine's link navigation: an activated link assigns the location (`window_location_assign`). */
export function linkNavigationInstallCpp(
    engine: string,
    options: RuntimeLocationOptions,
): string {
    return `bbl::ui_set_link_navigation(${engine}, [](const std::string& url) { bbl::pal::window_location_assign(url, ${runtimeLocationHrefCpp(options)}); })`;
}

/**
 * The document's URL, which relative links resolve against: the live href
 * where the program navigates its query, else the deployment's.
 */
export function documentUrlCpp(
    options: RuntimeLocationOptions &
        Pick<LoweringServices["options"], "runtimeLocationSearch">,
): string {
    return options.runtimeLocationSearch
        ? runtimeLocationHrefCpp(options)
        : stringLiteral(deploymentUrl(options).href + options.search);
}

/**
 * `location.search = query` or `location.href = url` (`member`) of
 * `value`, the document's live href `href`, as both pipelines spell it;
 * `location.assign(url)` is the href's.
 */
export function windowLocationStoreCpp(
    member: "search" | "href",
    value: string,
    href: string,
): string {
    return member === "search"
        ? `bbl::pal::window_location_set_search(${value})`
        : `bbl::pal::window_location_assign(${value}, ${href})`;
}







/**
 * `document.hidden` (a bool) or `document.visibilityState` (a string) over
 * the document's hidden state `hiddenCpp`. Both pipelines read it.
 */
export function documentVisibilityCpp(
    hiddenCpp: string,
    property: "hidden" | "visibilityState",
): string {
    return property === "hidden"
        ? hiddenCpp
        : `std::string(${hiddenCpp} ? "hidden" : "visible")`;
}




