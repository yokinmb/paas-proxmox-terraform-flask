variable "proxmox_endpoint" {
  description = "URL de l'API Proxmox VE"
  type        = string
}

variable "proxmox_node" {
  description = "Nom du noeud Proxmox cible"
  type        = string
  default     = "pve"
}

variable "machine_type" {
  description = "Type de machine : vm ou lxc"
  type        = string
}

variable "app_name" {
  description = "Nom de l'application déployée"
  type        = string
}

variable "framework" {
  description = "Framework cible (django, flask, nodejs, laravel, static)"
  type        = string
}

variable "github_url" {
  description = "URL du dépôt GitHub"
  type        = string
}

variable "branch" {
  description = "Branche Git à cloner"
  type        = string
  default     = "main"
}

variable "cores" {
  description = "Nombre de coeurs CPU"
  type        = number
  default     = 1
}

variable "memory" {
  description = "Mémoire RAM en Mo"
  type        = number
  default     = 1024
}

variable "disk_size" {
  description = "Taille du disque en Go"
  type        = number
  default     = 10
}

variable "disk_storage" {
  description = "Nom du storage Proxmox pour les disques"
  type        = string
  default     = "local-lvm"
}

variable "vm_template_id" {
  description = "ID du template VM cloud-init Ubuntu"
  type        = number
  default     = 9000
}

variable "lxc_template" {
  description = "Identifiant du template LXC Ubuntu"
  type        = string
}

variable "bridge" {
  description = "Bridge réseau Proxmox"
  type        = string
  default     = "vmbr0"
}

variable "ip_address" {
  description = "Adresse IP statique allouée à la machine"
  type        = string
}

variable "gateway" {
  description = "Passerelle réseau"
  type        = string
}

variable "dns_server" {
  description = "Serveur DNS"
  type        = string
  default     = "8.8.8.8"
}

variable "ssh_public_key" {
  description = "Clé publique SSH injectée dans la machine"
  type        = string
}

variable "ssh_private_key_path" {
  description = "Chemin local vers la clé privée SSH"
  type        = string
}
