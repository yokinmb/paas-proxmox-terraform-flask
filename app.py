"""Backend Flask orchestrant les déploiements PaaS via Terraform et Proxmox."""

import json
import os
import re
import shutil
import subprocess
import threading
import uuid
from datetime import datetime, timezone
from functools import wraps
from pathlib import Path

from flask import Flask, Response, jsonify, render_template, request

import config

app = Flask(__name__)
state_lock = threading.Lock()

APP_NAME_RE = re.compile(r"^[a-z][a-z0-9-]{2,29}$")
BRANCH_RE = re.compile(r"^[a-zA-Z0-9._/-]{1,50}$")
GITHUB_URL_RE = re.compile(r"^https://github\.com/[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+(\.git)?$")


def check_auth(username: str, password: str) -> bool:
    return username == config.PAAS_AUTH_USER and password == config.PAAS_AUTH_PASSWORD


def requires_auth(f):
    """Active HTTP Basic Auth si PAAS_AUTH_USER et PAAS_AUTH_PASSWORD sont définis."""
    @wraps(f)
    def decorated(*args, **kwargs):
        if not (config.PAAS_AUTH_USER and config.PAAS_AUTH_PASSWORD):
            return f(*args, **kwargs)
        auth = request.authorization
        if not auth or not check_auth(auth.username, auth.password):
            return Response(
                "Authentification requise.",
                401,
                {"WWW-Authenticate": 'Basic realm="PaaS Privée"'},
            )
        return f(*args, **kwargs)
    return decorated


def _load_deployments() -> dict:
    if not config.DEPLOYMENTS_FILE.exists():
        return {}
    with config.DEPLOYMENTS_FILE.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def _save_deployments(data: dict) -> None:
    tmp_path = config.DEPLOYMENTS_FILE.with_suffix(".tmp")
    with tmp_path.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=2, ensure_ascii=False)
    tmp_path.replace(config.DEPLOYMENTS_FILE)


def _allocate_ip(deployments: dict) -> str | None:
    used_ips = {
        d["ip_address"]
        for d in deployments.values()
        if d.get("status") in {"en attente", "en cours", "en ligne", "suppression"}
    }
    for ip in config.IP_POOL:
        if ip not in used_ips:
            return ip
    return None


def _update_status(dep_id: str, status: str, error: str | None = None) -> None:
    with state_lock:
        deployments = _load_deployments()
        if dep_id in deployments:
            dep = deployments[dep_id]
            dep["status"] = status
            if error is not None:
                dep["error"] = error
            if status in {"en ligne", "échec"} and dep.get("created_at"):
                started = datetime.fromisoformat(dep["created_at"])
                dep["duration_seconds"] = max(1, int((datetime.now(timezone.utc) - started).total_seconds()))
            _save_deployments(deployments)


def _validate_payload(payload: dict) -> tuple[dict | None, str | None]:
    app_name = str(payload.get("app_name", "")).strip().lower()
    machine_type = str(payload.get("machine_type", "")).strip().lower()
    framework = str(payload.get("framework", "")).strip().lower()
    github_url = str(payload.get("github_url", "")).strip()
    branch = str(payload.get("branch", "main")).strip() or "main"
    size = str(payload.get("size", "small")).strip().lower()

    if not APP_NAME_RE.match(app_name):
        return None, "Nom d'application invalide (3-30 caractères, minuscules, chiffres et tirets uniquement)."
    if machine_type not in config.ALLOWED_MACHINE_TYPES:
        return None, "Type de machine invalide (vm ou lxc)."
    if framework not in config.ALLOWED_FRAMEWORKS:
        return None, "Framework non supporté."
    if size not in config.SIZE_PRESETS:
        return None, "Taille invalide (small, medium ou large)."
    if not GITHUB_URL_RE.match(github_url):
        return None, "URL GitHub invalide (format attendu : https://github.com/utilisateur/projet)."
    if not BRANCH_RE.match(branch) or ".." in branch:
        return None, "Nom de branche invalide."

    return {
        "app_name": app_name,
        "machine_type": machine_type,
        "framework": framework,
        "github_url": github_url,
        "branch": branch,
        "size": size,
    }, None


def _prepare_workspace(dep: dict) -> Path:
    ws_dir = config.WORKSPACES_DIR / dep["id"]
    ws_dir.mkdir(parents=True, exist_ok=True)

    for tf_file in config.TERRAFORM_TEMPLATE_DIR.glob("*.tf"):
        shutil.copy2(tf_file, ws_dir / tf_file.name)

    shutil.copytree(config.SCRIPTS_DIR, ws_dir / "scripts", dirs_exist_ok=True)

    ssh_pub_key = config.SSH_PUBLIC_KEY_PATH.read_text(encoding="utf-8").strip()
    preset = config.SIZE_PRESETS[dep["size"]]

    tfvars = {
        "proxmox_endpoint": config.PROXMOX_ENDPOINT,
        "proxmox_node": config.PROXMOX_NODE,
        "machine_type": dep["machine_type"],
        "app_name": dep["app_name"],
        "framework": dep["framework"],
        "github_url": dep["github_url"],
        "branch": dep["branch"],
        "cores": preset["cores"],
        "memory": preset["memory"],
        "disk_size": preset["disk"],
        "disk_storage": config.PROXMOX_DISK_STORAGE,
        "vm_template_id": config.PROXMOX_VM_TEMPLATE_ID,
        "lxc_template": config.PROXMOX_LXC_TEMPLATE,
        "bridge": config.NETWORK_BRIDGE,
        "ip_address": dep["ip_address"],
        "gateway": config.NETWORK_GATEWAY,
        "dns_server": config.NETWORK_DNS,
        "ssh_public_key": ssh_pub_key,
        "ssh_private_key_path": config.SSH_PRIVATE_KEY_PATH.as_posix(),
    }

    with (ws_dir / "terraform.tfvars.json").open("w", encoding="utf-8") as fh:
        json.dump(tfvars, fh, indent=2)

    return ws_dir


def _run_terraform_cmd(ws_dir: Path, log_path: Path, args: list[str]) -> int:
    env = os.environ.copy()
    with log_path.open("a", encoding="utf-8") as log_file:
        log_file.write(f"\n=== terraform {' '.join(args)} ===\n")
        log_file.flush()
        proc = subprocess.Popen(
            ["terraform", *args],
            cwd=str(ws_dir),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        assert proc.stdout is not None
        for line in proc.stdout:
            log_file.write(line)
            log_file.flush()
        return proc.wait()


def _deploy_worker(dep_id: str, ws_dir: Path) -> None:
    log_path = ws_dir / "deploy.log"
    _update_status(dep_id, "en cours")

    if _run_terraform_cmd(ws_dir, log_path, ["init", "-no-color"]) != 0:
        _update_status(dep_id, "échec", "Échec de terraform init")
        return

    if _run_terraform_cmd(ws_dir, log_path, ["apply", "-auto-approve", "-no-color"]) != 0:
        _update_status(dep_id, "échec", "Échec de terraform apply")
        return

    _update_status(dep_id, "en ligne")


def _destroy_worker(dep_id: str, ws_dir: Path) -> None:
    log_path = ws_dir / "deploy.log"
    rc = _run_terraform_cmd(ws_dir, log_path, ["destroy", "-auto-approve", "-no-color"])
    if rc != 0:
        _update_status(dep_id, "échec", "Échec de terraform destroy")
        return

    with state_lock:
        deployments = _load_deployments()
        deployments.pop(dep_id, None)
        _save_deployments(deployments)

    shutil.rmtree(ws_dir, ignore_errors=True)


@app.route("/")
@requires_auth
def index():
    return render_template("index.html")


@app.route("/api/deploy", methods=["POST"])
@requires_auth
def create_deployment():
    payload = request.get_json(silent=True) or {}
    clean, err = _validate_payload(payload)
    if err or clean is None:
        return jsonify({"error": err}), 400

    if not config.SSH_PUBLIC_KEY_PATH.exists() or not config.SSH_PRIVATE_KEY_PATH.exists():
        return jsonify({"error": "Clés SSH introuvables sur le serveur contrôleur."}), 500

    with state_lock:
        deployments = _load_deployments()
        if any(d["app_name"] == clean["app_name"] for d in deployments.values()):
            return jsonify({"error": f"Une application nommée '{clean['app_name']}' existe déjà."}), 409

        ip_address = _allocate_ip(deployments)
        if not ip_address:
            return jsonify({"error": "Aucune adresse IP disponible dans le pool."}), 503

        dep_id = uuid.uuid4().hex[:8]
        dep = {
            "id": dep_id,
            **clean,
            "ip_address": ip_address,
            "url": f"http://{ip_address}",
            "status": "en attente",
            "error": None,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        deployments[dep_id] = dep
        _save_deployments(deployments)

    ws_dir = _prepare_workspace(dep)
    threading.Thread(target=_deploy_worker, args=(dep_id, ws_dir), daemon=True).start()
    return jsonify(dep), 202


@app.route("/api/deployments", methods=["GET"])
@requires_auth
def list_deployments():
    with state_lock:
        deployments = _load_deployments()
    items = sorted(deployments.values(), key=lambda d: d.get("created_at", ""), reverse=True)
    return jsonify(items)


@app.route("/api/deployments/<dep_id>", methods=["GET"])
@requires_auth
def get_deployment(dep_id: str):
    with state_lock:
        dep = _load_deployments().get(dep_id)
    if not dep:
        return jsonify({"error": "Déploiement introuvable."}), 404
    return jsonify(dep)


@app.route("/api/deployments/<dep_id>/logs", methods=["GET"])
@requires_auth
def get_deployment_logs(dep_id: str):
    with state_lock:
        dep = _load_deployments().get(dep_id)
    if not dep:
        return jsonify({"error": "Déploiement introuvable."}), 404

    log_path = config.WORKSPACES_DIR / dep_id / "deploy.log"
    if not log_path.exists():
        return jsonify({"logs": "En attente du démarrage des journaux..."})

    lines = log_path.read_text(encoding="utf-8", errors="replace").splitlines()
    return jsonify({"logs": "\n".join(lines[-150:])})


@app.route("/api/deployments/<dep_id>", methods=["DELETE"])
@requires_auth
def delete_deployment(dep_id: str):
    with state_lock:
        deployments = _load_deployments()
        dep = deployments.get(dep_id)
        if not dep:
            return jsonify({"error": "Déploiement introuvable."}), 404
        if dep["status"] == "suppression":
            return jsonify({"message": "Suppression déjà en cours."}), 202
        dep["status"] = "suppression"
        _save_deployments(deployments)

    ws_dir = config.WORKSPACES_DIR / dep_id
    threading.Thread(target=_destroy_worker, args=(dep_id, ws_dir), daemon=True).start()
    return jsonify({"message": "Suppression lancée."}), 202


@app.route("/api/stats", methods=["GET"])
@requires_auth
def get_stats():
    with state_lock:
        deployments = _load_deployments()

    ip_map = {
        d["ip_address"]: {"app_name": d["app_name"], "status": d["status"], "machine_type": d["machine_type"]}
        for d in deployments.values()
        if d.get("status") in {"en attente", "en cours", "en ligne", "suppression"}
    }
    pool_details = [
        {"ip": ip, "assigned": ip_map.get(ip)}
        for ip in config.IP_POOL
    ]
    durations = [d["duration_seconds"] for d in deployments.values() if isinstance(d.get("duration_seconds"), (int, float))]

    return jsonify({
        "proxmox_node": config.PROXMOX_NODE,
        "proxmox_endpoint": config.PROXMOX_ENDPOINT,
        "disk_storage": config.PROXMOX_DISK_STORAGE,
        "bridge": config.NETWORK_BRIDGE,
        "gateway": config.NETWORK_GATEWAY,
        "vm_template_id": config.PROXMOX_VM_TEMPLATE_ID,
        "total": len(deployments),
        "online": sum(1 for d in deployments.values() if d.get("status") == "en ligne"),
        "building": sum(1 for d in deployments.values() if d.get("status") in {"en attente", "en cours", "suppression"}),
        "failed": sum(1 for d in deployments.values() if d.get("status") == "échec"),
        "ip_used": len(ip_map),
        "ip_total": len(config.IP_POOL),
        "avg_duration": round(sum(durations) / len(durations)) if durations else None,
        "ip_pool": pool_details,
    })


if __name__ == "__main__":
    config.WORKSPACES_DIR.mkdir(parents=True, exist_ok=True)
    app.run(host="0.0.0.0", port=5000, debug=True)
