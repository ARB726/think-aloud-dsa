"""Describe catalog arguments and render the same values in each compiled language."""

import json

COMPILED_LANGUAGES = ("c", "cpp", "java", "rust")
C_LISTS = {
    ("int", 1): "IntList",
    ("int", 2): "IntMatrix",
    ("int", 3): "IntTensor",
    ("string", 1): "StringList",
}
C_DECLARATIONS = """#include <stddef.h>
typedef struct { const int *items; size_t len; } IntList;
typedef struct { const IntList *items; size_t len; } IntMatrix;
typedef struct { const IntMatrix *items; size_t len; } IntTensor;
typedef struct { const char *const *items; size_t len; } StringList;
"""


def argument_types(samples):
    return [shape(values) for values in zip(*(sample["args"] for sample in samples), strict=True)]


def shape(values):
    if isinstance(values[0], (list, tuple)):
        children = [value for group in values for value in group]
        scalar, depth = shape(children) if children else ("int", 0)
        return scalar, depth + 1
    return ("string" if isinstance(values[0], str) else "int"), 0


def spelling(language, kind):
    scalar, depth = kind
    if language == "c" and depth:
        return C_LISTS[kind]
    name = {
        "c": ("int", "const char *"),
        "cpp": ("int", "std::string"),
        "java": ("int", "String"),
        "rust": ("i64", "String"),
    }[language][scalar == "string"]
    for _ in range(depth):
        if language == "java":
            name += "[]"
        else:
            container = "Vec" if language == "rust" else "std::vector"
            name = f"{container}<{name}>"
    return name


def literal(language, kind, value):
    scalar, depth = kind
    if not depth:
        if scalar == "int":
            return str(value)
        quoted = json.dumps(value)
        return f"String::from({quoted})" if language == "rust" else quoted
    inner = (scalar, depth - 1)
    content = ", ".join(literal(language, inner, item) for item in value)
    if language == "rust":
        return f"vec![{content}]"
    name = spelling(language, kind)
    if language == "c":
        if not value:
            return f"({name}){{NULL, 0}}"
        element = spelling(language, inner)
        return f"({name}){{({element}[]){{{content}}}, {len(value)}}}"
    prefix = "new " if language == "java" else ""
    return f"{prefix}{name}{{{content}}}"


def starter(language, names, kinds):
    parameters = []
    for name, kind in zip(names, kinds, strict=True):
        annotation = spelling(language, kind)
        parameters.append(f"{name}: {annotation}" if language == "rust" else f"{annotation} {name}")
    arguments = ", ".join(parameters)
    if language == "rust":
        signature = f"fn solve({arguments}) -> i64"
        return signature, f"{signature} {{\n    0\n}}\n"
    if language == "java":
        signature = f"long solve({arguments})"
        return signature, f"class Solution {{\n    {signature} {{\n        return 0;\n    }}\n}}\n"
    signature = f"long long solve({arguments})"
    prefix = (
        "// List and matrix inputs expose .items and .len.\n"
        if language == "c"
        else "#include <string>\n#include <vector>\n\n"
    )
    return signature, f"{prefix}{signature} {{\n    return 0;\n}}\n"
