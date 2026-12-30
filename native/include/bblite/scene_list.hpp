#pragma once

#include <bblite/js_gc.hpp>

#include <cstddef>
#include <initializer_list>
#include <memory>
#include <utility>
#include <vector>

namespace bbl {

/** The array a program holds of a scene's list, told each edit of it. */
template <typename T> struct SceneListArray {
    SceneListArray() = default;
    SceneListArray(const SceneListArray&) = delete;
    SceneListArray& operator=(const SceneListArray&) = delete;
    virtual ~SceneListArray() = default;
    virtual void push(const T& value) = 0;
    virtual void erase(std::size_t index) = 0;
    virtual void clear() = 0;
    virtual void trace(const js::TraceVisitor& visitor) const = 0;
};

/**
 * A list a scene shows its program (`scene.meshes`, `scene.lights`):
 * the engine reads it as the vector it is, and
 * the array a program read it as changes with it.
 */
template <typename T> class SceneList {
public:
    using value_type = T;
    using Storage = std::vector<T>;
    using const_iterator = typename Storage::const_iterator;

    SceneList() = default;
    SceneList(std::initializer_list<T> values) : values_(values) {}
    /** Another scene's list: its values, and no array of its program's. */
    SceneList(const SceneList& other) : values_(other.values_) {}
    SceneList& operator=(const SceneList& other) {
        if (this != &other) {
            clear();
            for (const T& value : other.values_)
                push_back(value);
        }
        return *this;
    }
    ~SceneList() = default;

    [[nodiscard]] bool empty() const noexcept { return values_.empty(); }
    [[nodiscard]] std::size_t size() const noexcept { return values_.size(); }
    [[nodiscard]] const T& operator[](std::size_t index) const { return values_[index]; }
    [[nodiscard]] const T& at(std::size_t index) const { return values_.at(index); }
    [[nodiscard]] const T& front() const { return values_.front(); }
    [[nodiscard]] const T& back() const { return values_.back(); }
    [[nodiscard]] const_iterator begin() const noexcept { return values_.begin(); }
    [[nodiscard]] const_iterator end() const noexcept { return values_.end(); }
    [[nodiscard]] operator const Storage&() const noexcept { return values_; }

    void push_back(T value) {
        values_.push_back(std::move(value));
        if (array_)
            array_->push(values_.back());
    }
    void erase(const_iterator position) {
        const auto index = static_cast<std::size_t>(position - values_.begin());
        values_.erase(position);
        if (array_)
            array_->erase(index);
    }
    void clear() {
        values_.clear();
        if (array_)
            array_->clear();
    }

    /** The array the program holds of it, once it read it. */
    [[nodiscard]] const std::shared_ptr<SceneListArray<T>>& array() const noexcept {
        return array_;
    }
    void share(std::shared_ptr<SceneListArray<T>> array) { array_ = std::move(array); }
    void gc_trace(const js::TraceVisitor& visitor) const {
        if (array_)
            array_->trace(visitor);
    }

private:
    Storage values_;
    std::shared_ptr<SceneListArray<T>> array_;
};

} // namespace bbl
