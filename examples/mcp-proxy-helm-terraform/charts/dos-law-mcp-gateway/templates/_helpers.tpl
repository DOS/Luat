{{/*
Expand the name of the chart.
*/}}
{{- define "dos-law-mcp-gateway.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "dos-law-mcp-gateway.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "dos-law-mcp-gateway.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels
*/}}
{{- define "dos-law-mcp-gateway.labels" -}}
helm.sh/chart: {{ include "dos-law-mcp-gateway.chart" . }}
{{ include "dos-law-mcp-gateway.selectorLabels" . }}
app.kubernetes.io/component: mcp-gateway
app.kubernetes.io/part-of: dos-law-enterprise-mcp-gateway
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Selector labels
*/}}
{{- define "dos-law-mcp-gateway.selectorLabels" -}}
app.kubernetes.io/name: {{ include "dos-law-mcp-gateway.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Create the name of the service account to use.
*/}}
{{- define "dos-law-mcp-gateway.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "dos-law-mcp-gateway.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Resolve the Kubernetes Secret name that supplies DOS_API_KEY and optional MCP_GATEWAY_AUTH_TOKEN.
*/}}
{{- define "dos-law-mcp-gateway.secretName" -}}
{{- if and .Values.secrets.externalSecret.enabled .Values.secrets.externalSecret.targetSecretName }}
{{- .Values.secrets.externalSecret.targetSecretName }}
{{- else }}
{{- required "secrets.existingSecret must be set to the Secret name containing DOS_API_KEY" .Values.secrets.existingSecret }}
{{- end }}
{{- end }}

{{/*
Resolve the container image reference, preferring an immutable SHA-256 digest when configured.
*/}}
{{- define "dos-law-mcp-gateway.image" -}}
{{- if .Values.image.digest }}
{{- printf "%s@%s" .Values.image.repository .Values.image.digest }}
{{- else }}
{{- printf "%s:%s" .Values.image.repository (default .Chart.AppVersion .Values.image.tag) }}
{{- end }}
{{- end }}

{{/*
Fail-closed validation of canonical upstream MCP endpoint and non-root security invariants.
*/}}
{{- define "dos-law-mcp-gateway.validateInvariants" -}}
{{- if ne .Values.gateway.upstreamUrl "https://api.dos.ai/mcp/law" }}
{{- fail "gateway.upstreamUrl must be strictly pinned to https://api.dos.ai/mcp/law" }}
{{- end }}
{{- if ne .Values.gateway.protocolVersion "2025-03-26" }}
{{- fail "gateway.protocolVersion must be 2025-03-26" }}
{{- end }}
{{- if not .Values.podSecurityContext.runAsNonRoot }}
{{- fail "podSecurityContext.runAsNonRoot must be true" }}
{{- end }}
{{- if or (lt (int .Values.podSecurityContext.runAsUser) 1000) (lt (int .Values.podSecurityContext.runAsGroup) 1000) (lt (int .Values.podSecurityContext.fsGroup) 1000) }}
{{- fail "podSecurityContext runAsUser, runAsGroup, and fsGroup must be non-root IDs >= 1000 (default 10001)" }}
{{- end }}
{{- if or (lt (int .Values.securityContext.runAsUser) 1000) (lt (int .Values.securityContext.runAsGroup) 1000) }}
{{- fail "securityContext runAsUser and runAsGroup must be non-root IDs >= 1000 (default 10001)" }}
{{- end }}
{{- if .Values.securityContext.allowPrivilegeEscalation }}
{{- fail "securityContext.allowPrivilegeEscalation must be false" }}
{{- end }}
{{- if not .Values.securityContext.readOnlyRootFilesystem }}
{{- fail "securityContext.readOnlyRootFilesystem must be true" }}
{{- end }}
{{- if .Values.serviceAccount.automount }}
{{- fail "serviceAccount.automount must be false" }}
{{- end }}
{{- if and .Values.autoscaling.enabled (lt (int .Values.autoscaling.maxReplicas) (int .Values.autoscaling.minReplicas)) }}
{{- fail "autoscaling.maxReplicas must be greater than or equal to autoscaling.minReplicas" }}
{{- end }}
{{- if and .Values.ingress.enabled (empty .Values.ingress.tls) }}
{{- fail "ingress.tls is required whenever ingress.enabled is true" }}
{{- end }}
{{- end }}
