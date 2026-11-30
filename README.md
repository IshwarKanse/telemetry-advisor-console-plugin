# Telemetry advisor console plugin

An OpenShift console dynamic plugin that shows the findings of the OpenTelemetry
telemetry advisor. It adds **Observe > Telemetry advisor** to the administrator
perspective:

- **Collector page** (`/observe/telemetry-advisor/<namespace>/<collector>`): the
  estimated volume of a collector, what its open findings could save, what applied
  policies drop, a bar that splits the volume into dropped, proposed and kept, the
  findings ranked by estimated volume, and a detail panel with the explanation, known
  users, sample records, the proposed `TelemetryPolicy`, the rendered collector
  configuration and the replay result. Stale findings, which the advisor no longer sees,
  are listed but count in none of the totals. Every number shows the window and sample
  percentage of the findings it sums. Estimates from a sample, in OTLP bytes before
  compression. Not a backend's billed size.
- **Fleet page** (`/observe/telemetry-advisor`): the collectors with findings in all
  projects, with their estimated volume, what they could save, their open findings and
  the policies applied to them, each linking to its collector page; and the findings
  that are on several collectors. Listing them needs permission to list
  `TelemetryRecommendation` resources in all projects.

The only actions are **Get manifest** and **Get manifest for all**. Both show a
`TelemetryPolicy` manifest, ready to copy or download, so that you can commit it to Git.
The plugin never creates or changes resources.

- **Get manifest** shows the manifest of one finding on one collector. It links the
  policy to its recommendation, so the advisor shows the recommendation as Applied once
  the policy is in the cluster.
- **Get manifest for all** is for a finding on several collectors. It is offered only
  when two or more collectors in a project have the finding and the advisor proposed
  them policies that do the same thing: the same match, keep and transform, and both
  enabled or both disabled (the id, name and description of each collector's policy
  may differ). It shows one `TelemetryPolicy` named `advisor-<fingerprint>` for each
  project where two or more collectors qualify, targeting those collectors. It can be
  used instead of the collectors' own `advisor-<collector>-<fingerprint>` policies: if
  you committed one of them, remove it when you commit the policy for all. Where the
  collectors of a project were proposed different policies, or only one collector in a
  project has the finding, get each collector's manifest from its page. A policy for
  all is not linked to a single recommendation, so it is not tracked as Applied on any
  one recommendation.

The plugin reads `TelemetryRecommendation` and `TelemetryAdvisor`
(`opentelemetry.io/v1alpha1`), and `OpenTelemetryCollector` and `ClusterLogForwarder`
for the connections between collectors, straight from the Kubernetes API through the
console, with the permissions of the signed-in user. It has no backend of its own: the
Go server in this repository only serves the built files over HTTPS.

## Connected collectors

Collectors often send to each other, for example agents that forward to a gateway. The
plugin finds these connections in the collectors' configuration: an `otlp`,
`otlp_grpc`, `otlphttp` or `otlp_http` exporter, used by a pipeline, whose endpoint is
another collector's Service (`<name>-collector` or `<name>-collector-headless`, with or
without the namespace, `.svc` or `.svc.cluster.local`). A `ClusterLogForwarder` OTLP
output to a collector's Service makes OpenShift Logging a source of that collector.

- **The pipeline strip.** On the fleet page, a **Pipeline** section above the
  collectors table draws the sources, the collectors and the backends (exporters that
  do not point at a collector) in columns, with arrows labelled with their signals.
  Each collector's box shows its volume, what it could save, its open findings and the
  policies applied to it, and links to its page. A connection that closes a cycle is
  dashed. With more than 10 collectors, the strip is a table of the connections. On a
  collector page the strip draws only what feeds the collector and where it sends, with
  the collector highlighted. The strip appears only when a collector sends to another,
  and on a collector page only when that collector sends to or receives from another
  collector: with one collector, or none connected, the pages look as before.
- **The advice.** The same finding on connected collectors describes the same records,
  so dropping it at the first collector, the one no other collector with the finding
  sends it to, removes it from every collector after it. Only connections that carry
  the finding's signal count.
  - On the fleet page, the finding's row reads "Drop at <first collector>: also removes
    it from <collectors after it>", and its volume counts once, at the first
    collectors. **Get manifest** shows the first collector's own manifest; with several
    first collectors, **Get manifest for all** covers only them. A collector with the
    same finding that sends it to none of the others is listed as not connected.
  - On a collector page, a finding that is also on a first collector upstream is
    labelled "Also on <first collector>". Its detail says that the data also passes
    through that collector, and **Get manifest** shows that collector's manifest, with
    one button per first collector when there are several. The summary cards keep the
    collector's own numbers. While the first collectors' policies are proposed, a line
    under **Could be saved** says how much of it they can drop upstream. Once they are
    all applied, another line says how much of it is already dropped upstream; it
    leaves that number once the copy goes Stale.
  - Once a first collector's policy is applied, the fleet row and the copies' pages no
    longer offer its manifest. When all the first collectors of a copy applied theirs,
    the fleet row reads "Dropped at <first collector>: also removed from <collectors
    after it>", and the collector page labels the copy "Dropped upstream at <first
    collector>" and says that it goes Stale once its data stops arriving. When only
    some applied theirs, the advice names the others and lists the applied ones as
    already dropped.
- **Permissions.** The connections need list and watch on `opentelemetrycollectors`
  (`opentelemetry.io`) and `clusterlogforwarders` (`observability.openshift.io`) in all
  projects. The advice on a collector page also needs list and watch on
  `telemetryrecommendations` in all projects. Without permission to list the
  collectors, the pages show no connections and say "Collector connections are not
  shown: you cannot list OpenTelemetryCollectors". Without the log forwarders, the
  strip has no OpenShift Logging source. Without the recommendations of all projects, a
  collector page shows no connections.

The advisor's own tap is added to the generated collector configuration, not to
`spec.config`, so it is not drawn. Applications that send to a collector are not drawn
either: a collector that no other collector sends to is an entry point.

## Build

Requirements: Node.js 20 or later with npm, Go 1.26, and podman or docker.

```sh
cd web
npm ci
npm run test:unit
npm run type-check
npm run lint
npm run build
```

Run the Go server tests with `make test-unit-backend`.

Build the image (the cluster runs `linux/amd64`):

```sh
docker build --platform=linux/amd64 \
  -t quay.io/<org>/telemetry-advisor-console-plugin:<tag> .
docker push quay.io/<org>/telemetry-advisor-console-plugin:<tag>
```

## Install with the Helm chart

The chart in `charts/telemetry-advisor-console-plugin` creates the plugin's
Deployment, Service (with a service serving certificate) and `ConsolePlugin`, and runs
a job that enables the plugin in the console operator configuration. The job appends
the plugin to `spec.plugins` and keeps the order of the plugins already there. To use a
serving certificate of your own, set `plugin.certificateSecretName` to a Secret with
`tls.crt` and `tls.key`.

```sh
helm upgrade -i telemetry-advisor-console-plugin charts/telemetry-advisor-console-plugin \
  -n telemetry-advisor-console-plugin --create-namespace \
  --set plugin.image=quay.io/<org>/telemetry-advisor-console-plugin:<tag>
```

To enable the plugin yourself instead, add `--set plugin.jobs.patchConsoles.enabled=false`
and add `telemetry-advisor-console-plugin` to `spec.plugins` of
`consoles.operator.openshift.io/cluster`.

## Development

Run `npm run start` in `web` to serve the plugin on port 9001, and
`npm run start-console` in another terminal to run a console in a container against
the cluster you are logged in to. The console is then at <http://localhost:9000>.

## Licence

Apache-2.0. This repository started as a copy of the
[distributed tracing console plugin](https://github.com/openshift/distributed-tracing-console-plugin).
