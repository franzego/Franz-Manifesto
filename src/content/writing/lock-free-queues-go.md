---
title: "Notes on Lock-Free Queues and Memory Ordering in Go"
date: 2026-10-11
thesis: "Why CAS loops beat mutexes under low contention—and quietly degrade into cache-line ping-pong when writers pile up."
readingRef: "What every systems programmer should know about concurrency"
---

Reading Matt Kline's concurrency primer alongside Go's `sync/atomic` package clarifies when lock-free queues actually win in production.

## 1. False Sharing & Cache Lines

Putting atomic `head` and `tail` indices adjacent in the same struct places them on the same 64-byte cache line. Every producer write invalidates the consumer's L1 cache line.

## 2. Padding the Head & Tail

```go
type RingBuffer struct {
	head atomic.Uint64
	_pad [56]byte // isolate cache line
	tail atomic.Uint64
}
```
