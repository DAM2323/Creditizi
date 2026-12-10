//// Minimal fuzzers for property tests, built on the compiler's PRNG.
//// Used only by tests (aiken-lang/fuzz is not available offline).

use aiken/builtin

/// One random byte (0..=255). Shrinks toward 0.
pub fn byte() -> Fuzzer<Int> {
  fn(prng: PRNG) {
    when prng is {
      Seeded { seed, choices } -> {
        let choice = builtin.index_bytearray(seed, 0)
        Some(
          (
            Seeded {
              seed: builtin.blake2b_256(seed),
              choices: builtin.cons_bytearray(choice, choices),
            },
            choice,
          ),
        )
      }
      Replayed { cursor, choices } ->
        if cursor >= 1 {
          let cursor = cursor - 1
          Some(
            (
              Replayed { cursor, choices },
              builtin.index_bytearray(choices, cursor),
            ),
          )
        } else {
          None
        }
    }
  }
}

/// Map the value of a fuzzer.
pub fn map(fuzz: Fuzzer<a>, f: fn(a) -> b) -> Fuzzer<b> {
  fn(prng) {
    when fuzz(prng) is {
      Some((prng, a)) -> Some((prng, f(a)))
      None -> None
    }
  }
}

/// Chain two fuzzers.
pub fn and_then(fuzz: Fuzzer<a>, f: fn(a) -> Fuzzer<b>) -> Fuzzer<b> {
  fn(prng) {
    when fuzz(prng) is {
      Some((prng, a)) -> f(a)(prng)
      None -> None
    }
  }
}

/// A constant fuzzer.
pub fn constant(a: a) -> Fuzzer<a> {
  fn(prng) { Some((prng, a)) }
}

/// A non-negative integer built from `n` random bytes (0..256^n).
pub fn natural(n: Int) -> Fuzzer<Int> {
  if n <= 0 {
    constant(0)
  } else {
    and_then(natural(n - 1), fn(acc) { map(byte(), fn(b) { acc * 256 + b }) })
  }
}

/// An integer in [lo, hi] (inclusive). Shrinks toward `lo`.
pub fn int_between(lo: Int, hi: Int) -> Fuzzer<Int> {
  map(natural(6), fn(n) { lo + n % ( hi - lo + 1 ) })
}
