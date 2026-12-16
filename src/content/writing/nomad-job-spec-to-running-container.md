---
title: "From Job Spec to Running Container: A First-Principles Guide to HashiCorp Nomad (and Its Go API)"
date: 2026-12-16
thesis: "How a single Go binary reconciles desired workload state into running containers via Raft, Gossip, and a four-stage pipeline—without inheriting Kubernetes-sized complexity."
---

A single `docker-compose.yml` file is usually the starting point of any deployment on the cloud. It works until you need to add a second node for redundancy or replication, need automated failover when a host (most likely the leader) dies, or want workloads placed based on actual CPU and memory availability. Going through the internet, the advice is simple: Kubernetes. It is an orchestration tool open-sourced by Google. It is a behemoth. If you decide to use it, you stand up an `etcd` server, an API server, controller managers, and a whole mountain of YAML complexity merely to get a few containers running. It is overkill most of the time—there has to be a middle ground. Here comes HashiCorp’s Nomad.

Nomad comes as a single Go binary, does not need sophisticated hardware, and stays small by design. Nomad doesn’t concern itself with the complexities that Kubernetes has to deal with. Its mission is simple: it reconciles desired workload state with available compute. It simply runs your application in containers for you on nodes. Network isolation, service routing, edge TLS, and mesh discovery remain intentionally separated. Specialized utilities such as CNI drivers and Consul help handle the other responsibilities.

Behind the scenes, Nomad leverages Raft for state consistency and a Gossip protocol for node discovery. It routes every application through a clean, four-stage flow: **Job Spec → Evaluation → Allocation → Task**. The official API package at [`github.com/hashicorp/nomad/api`](https://github.com/hashicorp/nomad/api) provides complete access to the control plane.

If you have experience writing Go, then I encourage you to go through the repo. It is one of the most rewarding experiences, period.

In this article, I will attempt to unpack what I discovered while digging into Nomad's underlying architecture: the exact mechanisms servers and clients use to align state, the movement of a job spec down to an active container, and the way these pieces assemble into a lean self-hosted architecture.

## 1. The Architecture Under the Hood

Even though Nomad ships as a single binary, every machine runs it in one of two modes: **Server** or **Client**.

### Server vs. Client

The **server** is the control plane. See it as the brain, the manager of the cluster. Servers expose the HTTP API that gets called and used, and they maintain the state of the cluster. Servers do not run containers—they manage the client nodes that eventually run the container workloads.

The **client** does the work in the cluster. These lightweight agents operate on machines where the real execution happens. They continuously emit heartbeats, handle schedule commands, and drive the execution loop of their assigned applications locally.

This split keeps failure domains clean. If a client node dies, the control plane stays intact and reschedules the lost workloads onto healthy machines. Conversely, if a server restarts or drops offline, containers already running on client nodes continue serving traffic uninterrupted while the control plane recovers.

### Raft

Nomad uses the Raft consensus algorithm to ensure that the server nodes (usually an odd number, e.g., 3 or 5, for the sake of quorum) have a shared agreement and understanding of the cluster in a region. Server nodes in different regions do not use Raft—they use a different algorithm to interface (the Gossip protocol). Client nodes also do not participate in Raft consensus; they simply receive instructions from the server nodes (the control plane).

One server is elected leader and processes all state changes, such as registering a job or committing a placement decision. Every write is appended to the leader's Raft log and replicated to a majority of followers before it is considered committed. If the leader crashes or loses network connectivity, the remaining servers detect the missed heartbeats and elect a new leader automatically, keeping cluster state consistent without manual intervention.

### Gossip Protocol

For lightweight server discovery, failure detection, and multi-region federation, Nomad pairs Raft with a Gossip protocol powered by HashiCorp's Serf library (based on the SWIM protocol). Rather than relying on a central registry to track which servers are alive, each server periodically pings random peers and exchanges membership updates. When a new server joins or an existing server stops responding, that information ripples across the cluster in logarithmic time. Gossip is eventually consistent and uses minimal bandwidth, serving as the decentralized glue that keeps servers aware of one another—both inside a single region and across federated datacenters.

## 2. The Pipeline

There are four distinct objects in Nomad that are used in building out our workloads on containers: **Job Spec**, **Evaluation**, **Allocation**, and **Task**.

### The Job Spec

Everything begins with a **Job**. A job is a declarative specification of what should be running, written in HCL or constructed as a Go struct. When a job is submitted, the Nomad server leader validates the spec and commits it to the Raft state store. At this point, no client node has been touched yet.

Internally, Nomad organizes every workload into a three-tier hierarchy:
- **Job**: defines the scheduler type (`service`—restarts on crash, `batch`, or `system`), target datacenters, and update strategy.
- **TaskGroup**: acts as the atomic unit of scheduling where all enclosed tasks are placed together on a single node and scaled together.
- **Task**: represents the actual execution unit, such as a Docker container declaring its driver (`docker`), image, port mappings, and resource reservations.

### The Evaluation

Submitting a job instantly triggers an **Evaluation**. This is very similar to a ticket delivered to the scheduler. It signals to the scheduler workers that *"the cluster's current state no longer matches its target state, and reconciliation is required."* Simply put: we have some work to do, and this is it.

### The Allocation

Once a node has been chosen, the scheduler creates an **Allocation** for the memory and CPU resources needed for the Task specified in the job spec. If no node can satisfy the job's resource or constraint requirements, the Evaluation completes with recorded placement failures rather than stalling silently.

### The Running Task

Nomad Client agents continuously watch the servers for Allocations assigned to their `NodeID`. The moment a new allocation arrives, the client takes over execution locally: it prepares the task's working directory and environment, calls Docker to pull the specified image, allocates dynamic host ports and maps them to the container's internal ports, starts the container, and monitors its health and exit status.

As the container boots, the client reports state transitions back to the servers, moving both the Allocation and its individual Tasks from `pending` to `running`. From there, the container is live and reachable at the client node's assigned `HostIP` and port.

## 3. Network Discovery

If Nomad is going to be scheduling and rescheduling workloads across nodes, it goes without saying that the network addresses of these containers will constantly be changing. Isolating container networks on a shared node is also tricky. Nomad handles this in two ways: **CNI plugins** and **Consul**.

### CNI Plugins (Container Network Interface)

Simple workloads can rely on host port mapping. But when a `TaskGroup` needs bridge networking, private group IPs, or sidecar proxies, Nomad enlists the help of CNI plugins. When an allocation starts, the Nomad client creates a shared Linux network namespace for the group and invokes the host's CNI plugin binaries to attach a virtual Ethernet (`veth`) pair, assign an IP, and configure routing. Co-located tasks communicate over `localhost` inside that shared namespace while staying isolated from every other allocation on the machine.

### Consul

Because an allocation on `10.0.1.4:24819` can be rescheduled to `10.0.1.7:31002` minutes later, static upstream addresses do not usually survive long. By adding a `service` block with a logical name, port label, and health check to a job spec, the Nomad client manages the entire registration lifecycle automatically. As soon as a container binds its dynamic port, Nomad registers the live `HostIP:Port` with Consul; Consul continuously probes the health check to filter out failing instances, and Nomad deregisters the old endpoint whenever an allocation stops or moves. Downstream services and reverse proxies simply query Consul by logical name—over DNS or HTTP—and always receive healthy, current addresses.

<figure class="diagram">
  <svg viewBox="0 0 660 400" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Nomad CNI network provisioning and Consul service discovery flow">
    <defs>
      <marker id="arr-nomad" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--ink)"/>
      </marker>
      <marker id="arr-nomad-soft" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--soft)"/>
      </marker>
    </defs>
    <rect x="14" y="14" width="380" height="372" fill="var(--surface)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="26" y="33" font-family="Geist Mono, monospace" font-size="10.5" fill="var(--soft)">NOMAD CLIENT NODE</text>
    <rect x="32" y="50" width="180" height="44" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="122" y="76" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11.5" fill="var(--ink)">Nomad Client Agent</text>
    <rect x="32" y="144" width="180" height="42" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="122" y="169" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11.5" fill="var(--ink)">CNI Plugin Binaries</text>
    <rect x="32" y="230" width="344" height="140" fill="var(--bg)" stroke="var(--ink)" stroke-dasharray="4 3" stroke-width="1"/>
    <text x="364" y="248" text-anchor="end" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">ALLOCATION (TASKGROUP)</text>
    <rect x="48" y="260" width="312" height="42" fill="var(--surface)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="204" y="277" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11" fill="var(--ink)">Shared Linux Network Namespace</text>
    <text x="204" y="293" text-anchor="middle" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">(veth + isolated IP)</text>
    <line x1="204" y1="302" x2="204" y2="318" stroke="var(--ink)" stroke-width="1.2"/>
    <rect x="48" y="318" width="312" height="42" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="204" y="335" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11" fill="var(--ink)">Docker Container</text>
    <text x="204" y="351" text-anchor="middle" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">(localhost / dynamic port)</text>
    <line x1="122" y1="94" x2="122" y2="140" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-nomad)"/>
    <text x="132" y="121" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">1. Provision network</text>
    <line x1="122" y1="186" x2="122" y2="256" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-nomad)"/>
    <text x="132" y="213" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">2. Attach veth &amp; routing</text>
    <rect x="456" y="50" width="190" height="50" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="551" y="71" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11" fill="var(--ink)">Downstream Services</text>
    <text x="551" y="87" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11" fill="var(--ink)">/ Reverse Proxy</text>
    <rect x="456" y="176" width="190" height="54" fill="var(--surface)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="551" y="199" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11" fill="var(--ink)">Consul Service Catalog</text>
    <text x="551" y="216" text-anchor="middle" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">(DNS &amp; HTTP API)</text>
    <path d="M 212 72 L 424 72 L 424 203 L 452 203" fill="none" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-nomad)"/>
    <text x="303" y="52" text-anchor="middle" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">3. Register HostIP:Port</text>
    <text x="303" y="65" text-anchor="middle" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">+ Health Check</text>
    <line x1="551" y1="100" x2="551" y2="172" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-nomad)"/>
    <rect x="488" y="119" width="126" height="32" fill="var(--bg)"/>
    <text x="551" y="132" text-anchor="middle" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">4. Query by</text>
    <text x="551" y="145" text-anchor="middle" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">logical name</text>
    <path d="M 551 230 L 551 339 L 364 339" fill="none" stroke="var(--soft)" stroke-width="1.1" stroke-dasharray="4 3" marker-end="url(#arr-nomad-soft)"/>
    <text x="484" y="357" text-anchor="middle" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">Continuous health probes</text>
  </svg>
  <figcaption>Fig 1. CNI isolates each TaskGroup inside its own network namespace while Consul turns shifting dynamic endpoints into stable logical service names.</figcaption>
</figure>

## 4. What Does a Complete, Self-Hosted Platform Actually Look Like on Modest Hardware?

Instead of adopting a monolithic control plane, you can compose four focused tools where each layer owns a single responsibility:

- **Tailscale** forms the private network foundation. It links every server and client node into an encrypted WireGuard mesh with stable private IPs, eliminating manual firewall gymnastics and keeping Raft traffic, Nomad RPC ports, and internal container endpoints completely off the public internet.
- **Nomad** sits over that private mesh, pooling your nodes' CPU and memory and handling scheduling, placement, and automatic restarts.
- **Consul** captures every container's live `TailscaleIP:Port` whenever it boots or migrates to a different machine and monitors its health checks, turning shifting allocations into reliable logical service names.
- **Caddy** sits at the public edge as the ingress layer. It terminates HTTPS with automatic TLS certificates, queries Consul for healthy upstream instances, and reverse-proxies requests over the Tailscale mesh directly to the running Nomad allocation. External traffic only ever touches Caddy; the rest of the cluster remains invisible from the outside.

> The real advantage of this stack isn't just its small memory footprint—it is clarity. When TLS fails, you inspect Caddy. When peers drop packets, you check Tailscale. When a container refuses to place, you read Nomad's evaluation.

Every boundary stays explicit, giving you multi-node scheduling, automated failover, and clean service routing without inheriting a heavyweight control plane to maintain.
