---
title: "Why KV-Cache Fragmentation Kills Throughput (and How PagedAttention Fixes It)"
date: 2026-11-14
thesis: "Pre-allocating contiguous GPU memory for worst-case sequence lengths wastes over 60% of VRAM before a single request finishes."
readingRef: "Efficient Memory Management for Large Language Model Serving with PagedAttention"
---

When serving autoregressive LLMs, compute is rarely the first bottleneck—GPU memory capacity for the Key-Value cache is. Here is how virtual memory paging from operating systems translates directly to attention blocks.

## 1. The Contiguous Allocation Tax

Standard inference frameworks reserve a contiguous tensor of size `max_seq_len` for each active request because CUDA kernels expect linear strides. Even if a prompt only generates 120 tokens, a 4096-token reservation sits locked until generation ends.

$$
M_{\text{KV}} = 2 \cdot L \cdot n_{\text{heads}} \cdot d_{\text{head}} \cdot S \cdot \text{sizeof}(\text{fp16})
$$

## 2. Logical vs. Physical Blocks

PagedAttention borrows virtual memory directly from operating systems: split each sequence's KV cache into fixed-size blocks (e.g., 16 tokens per block) and store a lightweight block table mapping logical indices to non-contiguous physical frames in VRAM.

<figure class="diagram">
  <svg viewBox="0 0 640 165" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="PagedAttention logical to physical block mapping">
    <defs>
      <marker id="arr-paged" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--ink)"/>
      </marker>
    </defs>
    <text x="20" y="24" font-family="Geist Mono, monospace" font-size="11" fill="var(--soft)">LOGICAL KV BLOCKS</text>
    <rect x="20" y="38" width="120" height="32" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="80" y="58" text-anchor="middle" font-family="Geist Mono, monospace" font-size="12" fill="var(--ink)">Block 0 [0..15]</text>
    <rect x="20" y="78" width="120" height="32" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="80" y="98" text-anchor="middle" font-family="Geist Mono, monospace" font-size="12" fill="var(--ink)">Block 1 [16..31]</text>
    <rect x="20" y="118" width="120" height="32" fill="var(--surface)" stroke="var(--soft)" stroke-dasharray="3 3" stroke-width="1.2"/>
    <text x="80" y="138" text-anchor="middle" font-family="Geist Mono, monospace" font-size="12" fill="var(--soft)">Unallocated</text>
    <text x="275" y="24" font-family="Geist Mono, monospace" font-size="11" fill="var(--soft)">BLOCK TABLE</text>
    <rect x="275" y="48" width="90" height="52" fill="var(--surface)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="320" y="70" text-anchor="middle" font-family="Geist Mono, monospace" font-size="12" fill="var(--ink)">0 → #7</text>
    <text x="320" y="90" text-anchor="middle" font-family="Geist Mono, monospace" font-size="12" fill="var(--ink)">1 → #2</text>
    <text x="470" y="24" font-family="Geist Mono, monospace" font-size="11" fill="var(--soft)">PHYSICAL VRAM</text>
    <rect x="470" y="38" width="140" height="32" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="540" y="58" text-anchor="middle" font-family="Geist Mono, monospace" font-size="12" fill="var(--ink)">Frame #2 (Req A)</text>
    <rect x="470" y="78" width="140" height="32" fill="var(--surface)" stroke="var(--soft)" stroke-width="1"/>
    <text x="540" y="98" text-anchor="middle" font-family="Geist Mono, monospace" font-size="12" fill="var(--soft)">Frame #4 (Req B)</text>
    <rect x="470" y="118" width="140" height="32" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="540" y="138" text-anchor="middle" font-family="Geist Mono, monospace" font-size="12" fill="var(--ink)">Frame #7 (Req A)</text>
    <line x1="140" y1="54" x2="270" y2="66" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-paged)"/>
    <line x1="140" y1="94" x2="270" y2="86" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-paged)"/>
    <line x1="365" y1="66" x2="465" y2="132" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-paged)"/>
    <line x1="365" y1="86" x2="465" y2="54" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-paged)"/>
  </svg>
  <figcaption>Fig 1. Non-contiguous physical frames eliminate internal fragmentation and enable copy-on-write prefix sharing.</figcaption>
</figure>

## 3. Block Table Lookup

```python
def append_token_slot(seq_id, seq_len, block_size=16):
    logical_idx = seq_len // block_size
    offset = seq_len % block_size
    if offset == 0:
        frame = free_frames.pop()
        block_tables[seq_id].append(frame)
    return block_tables[seq_id][logical_idx], offset
```
