terraform {
  required_version = ">= 1.4.0"
  required_providers {
    proxmox = {
      source  = "bpg/proxmox"
      version = ">= 0.50.0"
    }
  }
}

# Le jeton PROXMOX_VE_API_TOKEN et PROXMOX_VE_INSECURE sont lus
# automatiquement depuis les variables d'environnement.
provider "proxmox" {
  endpoint = var.proxmox_endpoint
}

locals {
  ssh_user = var.machine_type == "vm" ? "ubuntu" : "root"
}

resource "proxmox_virtual_environment_vm" "app_vm" {
  count     = var.machine_type == "vm" ? 1 : 0
  name      = var.app_name
  node_name = var.proxmox_node

  clone {
    vm_id = var.vm_template_id
  }

  agent {
    enabled = true
  }

  cpu {
    cores = var.cores
  }

  memory {
    dedicated = var.memory
  }

  disk {
    datastore_id = var.disk_storage
    interface    = "scsi0"
    size         = var.disk_size
  }

  network_device {
    bridge = var.bridge
  }

  initialization {
    ip_config {
      ipv4 {
        address = "${var.ip_address}/24"
        gateway = var.gateway
      }
    }

    dns {
      servers = [var.dns_server]
    }

    user_account {
      username = "ubuntu"
      keys     = [trimspace(var.ssh_public_key)]
    }
  }
}

resource "proxmox_virtual_environment_container" "app_lxc" {
  count        = var.machine_type == "lxc" ? 1 : 0
  node_name    = var.proxmox_node
  unprivileged = true

  features {
    nesting = true
  }

  operating_system {
    template_file_id = var.lxc_template
    type             = "ubuntu"
  }

  cpu {
    cores = var.cores
  }

  memory {
    dedicated = var.memory
  }

  disk {
    datastore_id = var.disk_storage
    size         = var.disk_size
  }

  network_interface {
    name   = "eth0"
    bridge = var.bridge
  }

  initialization {
    hostname = var.app_name

    ip_config {
      ipv4 {
        address = "${var.ip_address}/24"
        gateway = var.gateway
      }
    }

    dns {
      servers = [var.dns_server]
    }

    user_account {
      keys = [trimspace(var.ssh_public_key)]
    }
  }
}

resource "terraform_data" "provision_app" {
  depends_on = [
    proxmox_virtual_environment_vm.app_vm,
    proxmox_virtual_environment_container.app_lxc,
  ]

  connection {
    type        = "ssh"
    user        = local.ssh_user
    private_key = file(var.ssh_private_key_path)
    host        = var.ip_address
    timeout     = "5m"
  }

  provisioner "file" {
    source      = "${path.module}/scripts/install_framework.sh"
    destination = "/tmp/install_framework.sh"
  }

  provisioner "file" {
    source      = "${path.module}/scripts/deploy_app.sh"
    destination = "/tmp/deploy_app.sh"
  }

  provisioner "remote-exec" {
    inline = [
      "sed -i 's/\\r$//' /tmp/install_framework.sh /tmp/deploy_app.sh",
      "chmod +x /tmp/install_framework.sh /tmp/deploy_app.sh",
      "sudo bash /tmp/install_framework.sh '${var.framework}'",
      "sudo bash /tmp/deploy_app.sh '${var.app_name}' '${var.framework}' '${var.github_url}' '${var.branch}'",
    ]
  }
}
