# Telemetry advisor console plugin

An OpenShift console dynamic plugin that shows the findings of the OpenTelemetry
telemetry advisor. It adds **Observe > Telemetry advisor** to the administrator
perspective:

- **Collector page** (`/observe/telemetry-advisor/<namespace>/<collector>`): the
  estimated volume of a collector, what its open findings could save, what applied
  policies drop, a bar that splits the volume into dropped, proposed and kept, the
  findings ranked by estimated volume, and a detail panel with the explanation, known
  users, sample records, the proposed `TelemetryPolicy`, the rendered collector
  configuration and the replay result. Every number shows the window and sample
  percentage it comes from. Estimates from a sample, in OTLP bytes before compression. Not a
  backend's billed size.
- **Fleet page** (`/observe/telemetry-advisor`): the collectors with findings in all
  projects, with their estimated volume, what they could save, their open findings and
  the policies applied to them, each linking to its collector page; and the findings
  that are on several collectors. Listing them needs permission to list
  `TelemetryRecommendation` resources in all projects.

The only actions are **Get manifest**, which shows the `TelemetryPolicy` manifest of a
finding, and **Get manifest for all**, which shows one `TelemetryPolicy` per project
for a finding on several collectors, targeting all of them. Both are ready to copy or
download, so that you can commit them to Git. The plugin never creates or changes
resources.

The plugin reads `TelemetryRecommendation`, `TelemetryPolicy` and `TelemetryAdvisor`
(`opentelemetry.io/v1alpha1`) straight from the Kubernetes API through the console,
with the permissions of the signed-in user. It has no backend of its own: the Go
server in this repository only serves the built files over HTTPS.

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
a job that enables the plugin in the console operator configuration.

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
