output "app_url" {
  description = "Adresse d'accès HTTP à l'application"
  value       = "http://${var.ip_address}"
}

output "ip_address" {
  description = "Adresse IP statique allouée"
  value       = var.ip_address
}

output "machine_type" {
  description = "Type de machine créé"
  value       = var.machine_type
}
