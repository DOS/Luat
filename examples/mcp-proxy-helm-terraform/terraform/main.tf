locals {
  target_namespace = var.create_namespace ? kubernetes_namespace_v1.gateway[0].metadata[0].name : var.namespace
  resolved_chart   = length(trimspace(var.chart_path)) > 0 ? var.chart_path : "${path.module}/../charts/dos-law-mcp-gateway"

  helm_values = {
    fullnameOverride = var.release_name
    replicaCount     = var.replica_count

    image = {
      repository = var.image_repository
      tag        = var.image_tag
      digest     = var.image_digest
      pullPolicy = "IfNotPresent"
    }

    serviceAccount = {
      create    = true
      automount = false
    }

    podSecurityContext = {
      runAsNonRoot = true
      runAsUser    = var.run_as_user
      runAsGroup   = var.run_as_group
      fsGroup      = var.run_as_group
      seccompProfile = {
        type = "RuntimeDefault"
      }
    }

    securityContext = {
      allowPrivilegeEscalation = false
      readOnlyRootFilesystem   = true
      runAsNonRoot             = true
      runAsUser                = var.run_as_user
      runAsGroup               = var.run_as_group
      capabilities = {
        drop = ["ALL"]
      }
      seccompProfile = {
        type = "RuntimeDefault"
      }
    }

    gateway = {
      upstreamUrl     = var.upstream_mcp_url
      protocolVersion = var.mcp_protocol_version
      allowedOrigins  = var.allowed_origins
    }

    otel = {
      serviceName              = var.otel_service_name
      endpoint                 = var.otel_exporter_otlp_endpoint
      allowInsecureClusterHttp = var.otel_allow_insecure_cluster_http
    }

    secrets = {
      existingSecret = var.existing_secret_name
      externalSecret = {
        enabled = var.enable_external_secret
        secretStoreRef = {
          name = var.external_secret_store_name
          kind = var.external_secret_store_kind
        }
        remoteApiKeyRef = {
          key      = var.external_secret_remote_key
          property = "DOS_API_KEY"
        }
        remoteAuthTokenRef = {
          enabled  = var.enable_remote_auth_token_sync
          key      = var.external_secret_remote_key
          property = "MCP_GATEWAY_AUTH_TOKEN"
        }
      }
    }

    service = {
      type = "ClusterIP"
      port = 8080
    }

    ingress = {
      enabled   = var.enable_ingress
      className = var.ingress_class_name
      hosts = [
        {
          host = var.ingress_host
          paths = [
            {
              path     = "/mcp"
              pathType = "Prefix"
            }
          ]
        }
      ]
      tls = [
        {
          secretName = var.ingress_tls_secret_name
          hosts      = [var.ingress_host]
        }
      ]
    }

    resources = {
      requests = {
        cpu    = var.cpu_request
        memory = var.memory_request
      }
      limits = {
        cpu    = var.cpu_limit
        memory = var.memory_limit
      }
    }

    autoscaling = {
      enabled     = var.autoscaling_enabled
      minReplicas = var.autoscaling_min_replicas
      maxReplicas = var.autoscaling_max_replicas
    }

    networkPolicy = {
      enabled = var.enable_network_policy
      allowIngressController = {
        enabled         = var.enable_ingress
        namespaceLabels = var.ingress_controller_namespace_labels
        podLabels       = var.ingress_controller_pod_labels
      }
    }
  }
}

resource "kubernetes_namespace_v1" "gateway" {
  count = var.create_namespace ? 1 : 0

  metadata {
    name = var.namespace

    labels = {
      "app.kubernetes.io/part-of"                  = "dos-law-enterprise-mcp-gateway"
      "pod-security.kubernetes.io/enforce"         = "restricted"
      "pod-security.kubernetes.io/enforce-version" = "latest"
      "pod-security.kubernetes.io/audit"           = "restricted"
      "pod-security.kubernetes.io/warn"            = "restricted"
    }
  }
}

resource "helm_release" "gateway" {
  name             = var.release_name
  namespace        = local.target_namespace
  chart            = local.resolved_chart
  create_namespace = false
  atomic           = true
  cleanup_on_fail  = true
  wait             = true
  timeout          = 300
  max_history      = 5

  values = [
    yamlencode(local.helm_values)
  ]

  lifecycle {
    precondition {
      condition     = !var.autoscaling_enabled || var.autoscaling_max_replicas >= var.autoscaling_min_replicas
      error_message = "autoscaling_max_replicas must be greater than or equal to autoscaling_min_replicas."
    }

    precondition {
      condition     = !var.enable_ingress || length(trimspace(var.ingress_tls_secret_name)) > 0
      error_message = "ingress_tls_secret_name is required whenever enable_ingress is true."
    }
  }
}
