output "namespace" {
  description = "Kubernetes namespace hosting the DOS Legal Core Enterprise MCP Gateway."
  value       = local.target_namespace
}

output "release_name" {
  description = "Deployed Helm release name."
  value       = helm_release.gateway.name
}

output "release_status" {
  description = "Helm release status reported by the cluster."
  value       = helm_release.gateway.status
}

output "chart_version" {
  description = "Deployed Helm chart version."
  value       = helm_release.gateway.metadata[0].version
}

output "cluster_mcp_endpoint" {
  description = "Cluster-internal Streamable HTTP MCP 2025-03-26 endpoint for approved internal AI clients."
  value       = "http://${helm_release.gateway.name}.${local.target_namespace}.svc.cluster.local:8080/mcp"
}

output "healthz_path" {
  description = "Container liveness probe HTTP path."
  value       = "/healthz"
}

output "readyz_path" {
  description = "Container readiness probe HTTP path."
  value       = "/readyz"
}

output "upstream_mcp_url" {
  description = "Pinned canonical DOS Legal Core MCP upstream endpoint (22 MCP tools)."
  value       = var.upstream_mcp_url
}

output "pod_security_standard" {
  description = "Kubernetes Pod Security Standard enforced on the gateway namespace."
  value       = "restricted"
}
