"""Configuration centrale de la plateforme PaaS privée."""

import ipaddress
import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")


def _build_ip_pool(start_ip: str, end_ip: str) -> list[str]:
    """Génère la liste ordonnée des adresses IP statiques disponibles."""
    start = ipaddress.IPv4Address(start_ip)
    end = ipaddress.IPv4Address(end_ip)
    if end < start:
        raise ValueError("IP_POOL_END doit être supérieure ou égale à IP_POOL_START")
    return [str(ipaddress.IPv4Address(int(start) + i)) for i in range(int(end) - int(start) + 1)]


PROXMOX_ENDPOINT = os.getenv("PROXMOX_ENDPOINT", "https://192.168.237.12:8006")
PROXMOX_NODE = os.getenv("PROXMOX_NODE", "pve")
PROXMOX_DISK_STORAGE = os.getenv("PROXMOX_DISK_STORAGE", "local-lvm")
PROXMOX_VM_TEMPLATE_ID = int(os.getenv("PROXMOX_VM_TEMPLATE_ID", "9000"))
PROXMOX_LXC_TEMPLATE = os.getenv(
    "PROXMOX_LXC_TEMPLATE",
    "local:vztmpl/ubuntu-22.04-standard_22.04-1_amd64.tar.zst",
)

NETWORK_BRIDGE = os.getenv("NETWORK_BRIDGE", "vmbr0")
NETWORK_GATEWAY = os.getenv("NETWORK_GATEWAY", "192.168.237.2")
NETWORK_DNS = os.getenv("NETWORK_DNS", "8.8.8.8")

IP_POOL = _build_ip_pool(
    os.getenv("IP_POOL_START", "192.168.237.200"),
    os.getenv("IP_POOL_END", "192.168.237.220"),
)

SSH_PUBLIC_KEY_PATH = Path(os.path.expanduser(os.getenv("SSH_PUBLIC_KEY_PATH", "~/.ssh/paas_key.pub")))
SSH_PRIVATE_KEY_PATH = Path(os.path.expanduser(os.getenv("SSH_PRIVATE_KEY_PATH", "~/.ssh/paas_key")))

PAAS_AUTH_USER = os.getenv("PAAS_AUTH_USER", "").strip()
PAAS_AUTH_PASSWORD = os.getenv("PAAS_AUTH_PASSWORD", "").strip()

TERRAFORM_TEMPLATE_DIR = BASE_DIR / "terraform"
SCRIPTS_DIR = BASE_DIR / "scripts"
WORKSPACES_DIR = BASE_DIR / "workspaces"
DEPLOYMENTS_FILE = BASE_DIR / "deployments.json"

ALLOWED_MACHINE_TYPES = {"vm", "lxc"}
ALLOWED_FRAMEWORKS = {"django", "flask", "nodejs", "laravel", "static"}

SIZE_PRESETS = {
    "small": {"cores": 1, "memory": 1024, "disk": 10},
    "medium": {"cores": 2, "memory": 2048, "disk": 20},
    "large": {"cores": 4, "memory": 4096, "disk": 40},
}
