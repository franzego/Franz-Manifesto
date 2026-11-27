---
title: "Writing an O(1) LFU Cache Without Losing Your Mind on Pointer Invariants"
date: 2026-10-28
thesis: "Maintaining doubly-linked frequency buckets makes eviction constant-time, provided you never delete an empty bucket out of order."
readingRef: "An O(1) algorithm for implementing the LFU cache eviction scheme"
---

Every implementation of Shah & Mitra's constant-time LFU paper looks crisp on paper—until a subtle pointer unlink leaves `min_freq` pointing to a stale bucket.

## 1. The Three Invariants

Keep two hash maps and a doubly-linked list of frequency nodes: every cache entry points to its parent frequency bucket, and `minFreq` always equals the head bucket's frequency when the cache is non-empty.

> An O(1) data structure is only O(1) if every pointer repair stays local—never scan for the next minimum frequency.

## 2. Bucket Promotion in Go

```go
func (c *Cache) touch(n *node) {
	oldBucket := n.bucket
	nextFreq := oldBucket.freq + 1
	nextBucket := ensureNextBucket(oldBucket, nextFreq)
	oldBucket.remove(n)
	nextBucket.pushFront(n)
	if oldBucket.empty() {
		c.unlink(oldBucket)
	}
}
```
