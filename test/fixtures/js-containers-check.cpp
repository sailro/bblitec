#include <bblite/js_data.hpp>

#include "allocation-tracker.hpp"

#include <cstdio>
#include <cstdlib>
#include <map>
#include <optional>
#include <random>
#include <string>
#include <vector>

using namespace bbl::js;

namespace {
void require(bool holds, const char* what, int line) {
    if (holds)
        return;
    std::printf("line %d: %s\n", line, what);
    std::exit(1);
}
#define REQUIRE(condition) require(condition, #condition, __LINE__)

std::mt19937 random_bits(7);
std::size_t below(std::size_t limit) { return random_bits() % limit; }

/** A slot of the model: its element, or why it holds none. */
template <typename T> struct ModelSlot {
    Slot slot = Slot::element;
    T value{};
};

template <typename T>
void same_slots(const SlottedVector<T>& values, const std::vector<ModelSlot<T>>& model) {
    REQUIRE(values.size() == model.size() && values.size() <= values.capacity());
    std::size_t filled = 0;
    while (filled < model.size() && model[filled].slot == Slot::element)
        ++filled;
    // A record may lag behind a hole that was filled, never ahead of one.
    REQUIRE(values.filled() <= filled);
    for (std::size_t index = 0; index < model.size(); ++index) {
        REQUIRE(values.slot(index) == model[index].slot);
        REQUIRE(values.late_element(index) == (model[index].slot == Slot::element));
        if (model[index].slot == Slot::element)
            REQUIRE(values[index] == model[index].value);
    }
}

/** Random writes, holes, moves and copies of an array's slots against a plain list of them. */
template <typename T, typename Make> void slots_follow_the_model(Make&& make) {
    static_assert(sizeof(SlottedVector<T>) == 24);
    for (int round = 0; round < 400; ++round) {
        SlottedVector<T> values;
        std::vector<ModelSlot<T>> model;
        for (int step = 0; step < 60; ++step) {
            const std::size_t size = model.size();
            const auto at = static_cast<std::ptrdiff_t>(below(size + 1));
            const auto count = below(4);
            const T value = make(step);
            switch (below(11)) {
            case 0:
            case 1:
                values.push_back(value);
                model.push_back({Slot::element, value});
                break;
            case 2:
                if (size != 0) {
                    values.pop_back();
                    model.pop_back();
                }
                break;
            case 3: {
                const Slot slot = below(2) == 0 ? Slot::hole : Slot::undefined;
                values.grow_empty(size + count, T{}, slot);
                model.resize(size + count, {slot, T{}});
                break;
            }
            case 4: {
                const std::vector<T> added(count, value);
                values.insert(values.begin() + at, added.begin(), added.end());
                model.insert(model.begin() + at, count, {Slot::element, value});
                break;
            }
            case 5: {
                const auto last = std::min<std::ptrdiff_t>(at + static_cast<std::ptrdiff_t>(count),
                                                           static_cast<std::ptrdiff_t>(size));
                values.erase(values.begin() + at, values.begin() + last);
                model.erase(model.begin() + at, model.begin() + last);
                break;
            }
            case 6:
                values.reverse();
                std::reverse(model.begin(), model.end());
                break;
            case 7:
                if (size != 0) {
                    const std::size_t index = below(size);
                    const Slot slot =
                        std::array{Slot::element, Slot::hole, Slot::undefined}[below(3)];
                    values[index] = slot == Slot::element ? value : T{};
                    values.set_slots(index, index + 1, slot);
                    model[index] = {slot, slot == Slot::element ? value : T{}};
                }
                break;
            case 8: {
                const std::size_t next = values.filled();
                if (values.fill_next()) {
                    values[next] = value;
                    if (next == size)
                        model.push_back({Slot::element, value});
                    else {
                        REQUIRE(model[next].slot == Slot::hole);
                        model[next] = {Slot::element, value};
                    }
                }
                break;
            }
            case 9: {
                SlottedVector<T> copied(values);
                same_slots(copied, model);
                values = std::move(copied);
                break;
            }
            default:
                values.resize(size / 2);
                model.resize(size / 2);
            }
            same_slots(values, model);
        }
    }
}

/** Every lookup, erase and iteration of a number-keyed Map against an ordered model. */
void numbers_key_a_map() {
    const auto exercise = [](auto&& next_key, int steps) {
        Map<double, double> map;
        std::map<double, double> model;
        std::vector<double> order;
        const auto forget = [&](double key) {
            const bool had = model.erase(key) != 0;
            REQUIRE(map.erase(key) == had);
            std::erase(order, key);
        };
        for (int step = 0; step < steps; ++step) {
            const double key = next_key(step);
            if (below(5) == 0) {
                forget(key);
            } else {
                map.set(key, step);
                if (!model.contains(key))
                    order.push_back(key);
                model[key] = step;
            }
            for (int probe = 0; probe < 3; ++probe) {
                const double asked = probe == 0 ? key : next_key(static_cast<int>(below(steps)));
                const auto found = map.get_owned(asked);
                REQUIRE(found.has_value() == model.contains(asked));
                REQUIRE(!found || *found == model[asked]);
            }
            REQUIRE(map.size() == model.size());
            if (step % 997 == 0) {
                std::size_t place = 0;
                for (const auto& [held, value] : map) {
                    REQUIRE(held == order[place++]);
                    REQUIRE(value == model[held]);
                }
                REQUIRE(place == order.size());
            }
            if (step == steps / 2) {
                map.clear();
                model.clear();
                order.clear();
            }
        }
        while (!order.empty())
            forget(order[below(order.size())]);
        REQUIRE(map.size() == 0 && !map.has(0.0));
    };
    exercise([](int step) { return static_cast<double>(step); }, 6000);
    exercise([](int step) { return static_cast<double>(6000 - step); }, 6000);
    exercise([](int step) { return static_cast<double>(step % 300); }, 6000);
    exercise([](int step) { return static_cast<double>(step % 90) * 1000.0; }, 3000);
    exercise([](int step) { return static_cast<double>(step % 700 - 350) / 2.0; }, 6000);
    // An owner's ids: each one erased a while after it was handed out.
    Map<double, double> sliding;
    for (int id = 1; id < 20000; ++id) {
        sliding.set(id, id);
        if (id > 500)
            REQUIRE(sliding.erase(id - 500));
        REQUIRE(*sliding.get_owned(id) == id && !sliding.has(id + 1));
        REQUIRE(id <= 500 || (!sliding.has(id - 500) && sliding.has(id - 499)));
    }
    REQUIRE(sliding.size() == 500);
}

/** A collection emptied past its kept size gives its nodes back, and one emptied in a walk ends it. */
void collections_refill() {
    Map<double, std::string> map;
    for (int round = 0; round < 2; ++round) {
        for (int key = 0; key < 60000; ++key)
            map.set(key, std::string(20, static_cast<char>('a' + key % 26)));
        REQUIRE(map.size() == 60000 && map.get_owned(59999)->front() == 'a' + 59999 % 26);
        map.clear();
        REQUIRE(map.size() == 0 && !map.has(1.0));
    }
    for (int key = 0; key < 10; ++key)
        map.set(key, "kept");
    int visited = 0;
    for ([[maybe_unused]] const auto& entry : map) {
        if (++visited == 3)
            map.clear();
    }
    REQUIRE(visited == 3 && map.size() == 0);
    map.set(1.0, "again");
    REQUIRE(map.size() == 1 && *map.get_owned(1.0) == "again");
}

/** The allocations of `run`, the second time it runs: the first one may fill what is kept. */
template <typename Run> std::size_t allocations_of(Run run) {
    run();
    const std::size_t before = allocation_count;
    run();
    return allocation_count - before;
}

/** An empty collection has no memory of its own to ask for, and one filled again asks for none. */
void small_collections_allocate_little() {
#if !defined(__SANITIZE_ADDRESS__)
    REQUIRE(allocations_of([] { Map<double, double> empty; }) == 0);
    REQUIRE(allocations_of([] { Set<std::string> empty; }) == 0);
    Map<double, double> numbers;
    Set<std::string> names;
    REQUIRE(allocations_of([&] {
                numbers.clear();
                names.clear();
                for (int key = 0; key < 10; ++key) {
                    numbers.set(key, key);
                    names.add(std::to_string(key));
                }
            }) == 0);
#endif
}
} // namespace

int main() {
    slots_follow_the_model<double>([](int step) { return step + 0.5; });
    slots_follow_the_model<std::string>(
        [](int step) { return "a text longer than the inline room " + std::to_string(step); });
    numbers_key_a_map();
    collections_refill();
    small_collections_allocate_little();
    std::puts("containers: ok");
}
