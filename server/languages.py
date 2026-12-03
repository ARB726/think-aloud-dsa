"""Algorithm language catalog and starter solutions for A Quiet Window."""

from typing import NamedTuple


class Language(NamedTuple):
    label: str
    filename: str
    starter: str


LANGUAGES = {
    "python3": Language(
        "Python 3",
        "solution.py",
        """def quiet_window(readings: list[int], budget: int) -> int:
    # Explain your approach, then implement it.
    return 0
""",
    ),
    "python": Language(
        "Python 2",
        "solution.py",
        """def quiet_window(readings, budget):
    return 0
""",
    ),
    "cpp": Language(
        "C++",
        "solution.cpp",
        """#include <vector>

int quiet_window(const std::vector<int>& readings, int budget) {
    return 0;
}
""",
    ),
    "java": Language(
        "Java",
        "Solution.java",
        """class Solution {
    public int quietWindow(int[] readings, int budget) {
        return 0;
    }
}
""",
    ),
    "c": Language(
        "C",
        "solution.c",
        """int quiet_window(const int *readings, int count, int budget) {
    return 0;
}
""",
    ),
    "csharp": Language(
        "C#",
        "Solution.cs",
        """public class Solution {
    public int QuietWindow(int[] readings, int budget) {
        return 0;
    }
}
""",
    ),
    "javascript": Language(
        "JavaScript",
        "solution.js",
        """function quietWindow(readings, budget) {
    return 0;
}
""",
    ),
    "typescript": Language(
        "TypeScript",
        "solution.ts",
        """function quietWindow(readings: number[], budget: number): number {
    return 0;
}
""",
    ),
    "ruby": Language(
        "Ruby",
        "solution.rb",
        """def quiet_window(readings, budget)
  0
end
""",
    ),
    "swift": Language(
        "Swift",
        "solution.swift",
        """func quietWindow(_ readings: [Int], _ budget: Int) -> Int {
    return 0
}
""",
    ),
    "go": Language(
        "Go",
        "solution.go",
        """package main

func quietWindow(readings []int, budget int) int {
    return 0
}
""",
    ),
    "scala": Language(
        "Scala",
        "Solution.scala",
        """object Solution {
  def quietWindow(readings: Array[Int], budget: Int): Int = {
    0
  }
}
""",
    ),
    "kotlin": Language(
        "Kotlin",
        "Solution.kt",
        """fun quietWindow(readings: IntArray, budget: Int): Int {
    return 0
}
""",
    ),
    "rust": Language(
        "Rust",
        "solution.rs",
        """pub fn quiet_window(readings: &[i32], budget: i32) -> i32 {
    0
}
""",
    ),
    "php": Language(
        "PHP",
        "solution.php",
        """<?php
function quietWindow(array $readings, int $budget): int {
    return 0;
}
""",
    ),
    "racket": Language(
        "Racket",
        "solution.rkt",
        """#lang racket
(provide quiet-window)

(define (quiet-window readings budget)
  0)
""",
    ),
    "erlang": Language(
        "Erlang",
        "solution.erl",
        """-module(solution).
-export([quiet_window/2]).

quiet_window(_Readings, _Budget) ->
    0.
""",
    ),
    "elixir": Language(
        "Elixir",
        "solution.ex",
        """defmodule Solution do
  def quiet_window(_readings, _budget), do: 0
end
""",
    ),
    "dart": Language(
        "Dart",
        "solution.dart",
        """int quietWindow(List<int> readings, int budget) {
  return 0;
}
""",
    ),
}
