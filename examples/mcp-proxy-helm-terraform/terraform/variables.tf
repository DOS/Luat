variable "namespace" {
  description = "Kubernetes namespace where the DOS Legal Core Enterprise MCP Gateway is deployed."
  type        = string
  default     = "dos-law-gateway"

  validation {
    condition     = can(regex("^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$", var.namespace))
    error_message = "namespace must be a valid DNS-1123 label (lowercase alphanumeric and hyphens, max 63 chars)."
  }
}

variable "create_namespace" {
  description = "Create the target Kubernetes namespace with Restricted Pod Security Standard (PSS) labels."
  type        = bool
  default     = true
}

variable "release_name" {
  description = "Helm release name for the Enterprise MCP Gateway."
  type        = string
  default     = "dos-law-mcp-gateway"

  validation {
    condition     = can(regex("^[a-z0-9](?:[-a-z0-9]{0,51}[a-z0-9])?$", var.release_name))
    error_message = "release_name must be a valid lowercase DNS-1123 label (max 53 chars)."
  }
}

variable "chart_path" {
  description = "Optional override path to the dos-law-mcp-gateway Helm chart directory. Defaults to ../charts/dos-law-mcp-gateway."
  type        = string
  default     = ""
}

variable "image_repository" {
  description = "Approved internal container registry repository for the hardened dos-law-mcp-gateway image."
  type        = string
  default     = "ghcr.io/your-org/dos-law-mcp-gateway"

  validation {
    condition     = length(trimspace(var.image_repository)) > 0
    error_message = "image_repository must be a non-empty container image repository path."
  }
}

variable "image_tag" {
  description = "Container image tag (ignored when image_digest is set)."
  type        = string
  default     = "0.54.0"

  validation {
    condition     = length(trimspace(var.image_tag)) > 0
    error_message = "image_tag must be non-empty."
  }
}

variable "image_digest" {
  description = "Optional immutable SHA-256 image digest (e.g. sha256:<64-hex-chars>) recommended for production."
  type        = string
  default     = ""

  validation {
    condition     = var.image_digest == "" || can(regex("^sha256:[a-f0-9]{64}$", var.image_digest))
    error_message = "image_digest must be empty or a valid sha256:<64-lowercase-hex-chars> digest."
  }
}

variable "upstream_mcp_url" {
  description = "Strictly allowlisted DOS Legal Core MCP Streamable HTTP endpoint."
  type        = string
  default     = "https://api.dos.ai/mcp/law"

  validation {
    condition     = var.upstream_mcp_url == "https://api.dos.ai/mcp/law"
    error_message = "upstream_mcp_url must be strictly pinned to https://api.dos.ai/mcp/law."
  }
}

variable "mcp_protocol_version" {
  description = "Streamable HTTP MCP protocol version."
  type        = string
  default     = "2025-03-26"

  validation {
    condition     = var.mcp_protocol_version == "2025-03-26"
    error_message = "mcp_protocol_version must be 2025-03-26."
  }
}

variable "run_as_user" {
  description = "Non-root Linux UID for the MCP gateway container (aligned with Dockerfile UID 10001)."
  type        = number
  default     = 10001

  validation {
    condition     = var.run_as_user >= 1000 && var.run_as_user <= 65534 && floor(var.run_as_user) == var.run_as_user
    error_message = "run_as_user must be a non-root integer UID between 1000 and 65534."
  }
}

variable "run_as_group" {
  description = "Non-root Linux GID/fsGroup for the MCP gateway container (aligned with Dockerfile GID 10001)."
  type        = number
  default     = 10001

  validation {
    condition     = var.run_as_group >= 1000 && var.run_as_group <= 65534 && floor(var.run_as_group) == var.run_as_group
    error_message = "run_as_group must be a non-root integer GID between 1000 and 65534."
  }
}

variable "replica_count" {
  description = "Static replica count used only when autoscaling_enabled is false."
  type        = number
  default     = 2

  validation {
    condition     = var.replica_count >= 1 && var.replica_count <= 100 && floor(var.replica_count) == var.replica_count
    error_message = "replica_count must be an integer between 1 and 100."
  }
}

variable "autoscaling_enabled" {
  description = "Enable HorizontalPodAutoscaler (autoscaling/v2)."
  type        = bool
  default     = true
}

variable "autoscaling_min_replicas" {
  description = "Minimum HPA replica count."
  type        = number
  default     = 2

  validation {
    condition     = var.autoscaling_min_replicas >= 1 && var.autoscaling_min_replicas <= 50 && floor(var.autoscaling_min_replicas) == var.autoscaling_min_replicas
    error_message = "autoscaling_min_replicas must be an integer between 1 and 50."
  }
}

variable "autoscaling_max_replicas" {
  description = "Maximum HPA replica count (must be >= autoscaling_min_replicas)."
  type        = number
  default     = 10

  validation {
    condition     = var.autoscaling_max_replicas >= 1 && var.autoscaling_max_replicas <= 100 && floor(var.autoscaling_max_replicas) == var.autoscaling_max_replicas
    error_message = "autoscaling_max_replicas must be an integer between 1 and 100."
  }
}

variable "existing_secret_name" {
  description = "Name of the pre-provisioned Kubernetes Secret (or ExternalSecret target Secret) containing DOS_API_KEY. Never pass raw API keys through Terraform variables or state."
  type        = string
  default     = "dos-law-mcp-secrets"

  validation {
    condition     = length(trimspace(var.existing_secret_name)) > 0 && !startswith(var.existing_secret_name, "dos_sk_")
    error_message = "existing_secret_name must be a non-empty Kubernetes Secret name and must never contain a raw dos_sk_ API key."
  }
}

variable "enable_external_secret" {
  description = "Render an ExternalSecret (external-secrets.io/v1beta1) to sync DOS_API_KEY from Vault, AWS Secrets Manager, GCP Secret Manager, or Azure Key Vault."
  type        = bool
  default     = false
}

variable "external_secret_store_name" {
  description = "Name of the External Secrets Operator SecretStore or ClusterSecretStore."
  type        = string
  default     = "enterprise-secret-store"

  validation {
    condition     = length(trimspace(var.external_secret_store_name)) > 0
    error_message = "external_secret_store_name must be non-empty."
  }
}

variable "external_secret_store_kind" {
  description = "Kind of External Secrets store reference (ClusterSecretStore or SecretStore)."
  type        = string
  default     = "ClusterSecretStore"

  validation {
    condition     = contains(["ClusterSecretStore", "SecretStore"], var.external_secret_store_kind)
    error_message = "external_secret_store_kind must be ClusterSecretStore or SecretStore."
  }
}

variable "external_secret_remote_key" {
  description = "Secret manager path/key storing DOS_API_KEY (never a raw API key literal)."
  type        = string
  default     = "dos-law/prod/mcp-gateway"

  validation {
    condition     = length(trimspace(var.external_secret_remote_key)) > 0 && !startswith(var.external_secret_remote_key, "dos_sk_")
    error_message = "external_secret_remote_key must be a non-empty secret path and must never contain a raw dos_sk_ API key."
  }
}

variable "enable_remote_auth_token_sync" {
  description = "Also sync optional MCP_GATEWAY_AUTH_TOKEN via ExternalSecret."
  type        = bool
  default     = false
}

variable "enable_network_policy" {
  description = "Enforce strict ingress and egress Kubernetes NetworkPolicy (DNS 53, public HTTPS 443 excluding RFC1918/metadata, optional OTLP 4318)."
  type        = bool
  default     = true
}

variable "enable_ingress" {
  description = "Create an internal TLS-encrypted Kubernetes Ingress for /mcp."
  type        = bool
  default     = false
}

variable "ingress_class_name" {
  description = "IngressClass name when enable_ingress is true."
  type        = string
  default     = "nginx"
}

variable "ingress_host" {
  description = "Internal FQDN served by TLS Ingress when enable_ingress is true."
  type        = string
  default     = "mcp-law.internal.example.com"

  validation {
    condition     = can(regex("^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$", var.ingress_host))
    error_message = "ingress_host must be a valid lowercase hostname."
  }
}

variable "ingress_tls_secret_name" {
  description = "Kubernetes TLS Secret name used by Ingress when enable_ingress is true."
  type        = string
  default     = "dos-law-mcp-gateway-tls"

  validation {
    condition     = length(trimspace(var.ingress_tls_secret_name)) > 0
    error_message = "ingress_tls_secret_name must be non-empty."
  }
}

variable "ingress_controller_namespace_labels" {
  description = "Kubernetes namespaceSelector matchLabels identifying the in-cluster Ingress controller namespace when enable_ingress is true (override for non-nginx proxy controllers such as Traefik, Contour, or Kong)."
  type        = map(string)
  default = {
    "kubernetes.io/metadata.name" = "ingress-nginx"
  }

  validation {
    condition     = length(var.ingress_controller_namespace_labels) > 0 && alltrue([for k, v in var.ingress_controller_namespace_labels : length(trimspace(k)) > 0 && length(trimspace(v)) > 0])
    error_message = "ingress_controller_namespace_labels must contain at least one non-empty label key/value pair."
  }
}

variable "ingress_controller_pod_labels" {
  description = "Kubernetes podSelector matchLabels identifying the Ingress controller pods when enable_ingress is true (override for non-nginx controllers)."
  type        = map(string)
  default = {
    "app.kubernetes.io/name" = "ingress-nginx"
  }

  validation {
    condition     = length(var.ingress_controller_pod_labels) > 0 && alltrue([for k, v in var.ingress_controller_pod_labels : length(trimspace(k)) > 0 && length(trimspace(v)) > 0])
    error_message = "ingress_controller_pod_labels must contain at least one non-empty label key/value pair."
  }
}

variable "otel_exporter_otlp_endpoint" {
  description = "Optional OpenTelemetry OTLP/HTTP JSON collector endpoint (HTTPS or in-cluster http://*.svc.cluster.local)."
  type        = string
  default     = ""

  validation {
    condition = (
      var.otel_exporter_otlp_endpoint == "" ||
      can(regex("^https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?(?:/[A-Za-z0-9._/-]*)?$", var.otel_exporter_otlp_endpoint)) ||
      can(regex("^http://[a-z0-9-]+\\.[a-z0-9-]+\\.svc\\.cluster\\.local(?::[0-9]{1,5})?(?:/[A-Za-z0-9._/-]*)?$", var.otel_exporter_otlp_endpoint))
    )
    error_message = "otel_exporter_otlp_endpoint must be empty, an HTTPS URL, or an in-cluster http://*.svc.cluster.local URL."
  }
}

variable "otel_allow_insecure_cluster_http" {
  description = "Allow plaintext HTTP ONLY when otel_exporter_otlp_endpoint targets an in-cluster *.svc.cluster.local collector."
  type        = bool
  default     = false
}

variable "otel_service_name" {
  description = "OpenTelemetry service.name attribute emitted by the gateway."
  type        = string
  default     = "dos-law-mcp-gateway"
}

variable "allowed_origins" {
  description = "Optional comma-separated browser Origin allowlist (leave empty to reject all browser Origin headers)."
  type        = string
  default     = ""
}

variable "cpu_request" {
  description = "Container CPU request."
  type        = string
  default     = "100m"
}

variable "memory_request" {
  description = "Container memory request."
  type        = string
  default     = "128Mi"
}

variable "cpu_limit" {
  description = "Container CPU limit."
  type        = string
  default     = "500m"
}

variable "memory_limit" {
  description = "Container memory limit."
  type        = string
  default     = "256Mi"
}
