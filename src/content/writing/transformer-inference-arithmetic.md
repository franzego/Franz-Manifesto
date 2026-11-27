---
title: "Arithmetic of Transformer Inference: Memory-Bound vs. Compute-Bound"
date: 2026-09-19
thesis: "Prefill saturates tensor cores; single-batch decoding spends 95% of its wall time waiting on HBM bandwidth."
readingRef: "Transformer Inference Arithmetic"
---

A short cheat sheet translating roofline arithmetic into concrete batch-size thresholds on modern GPUs.

## 1. Arithmetic Intensity

For a weight matrix of size $N \times N$, reading the weights once at batch size 1 yields an arithmetic intensity of roughly 1 FLOP/byte—well below the ~300 FLOP/byte ridge point of an H100.

$$
\text{Intensity}(B) \approx B \cdot \frac{\text{FLOPs}}{\text{Byte}}
$$

## 2. Why Batching Flips the Regime

Continuous batching packs dozens of decode steps into a single matrix multiply, amortizing every weight read across all active sequences simultaneously.
