from __future__ import annotations

from datetime import datetime, timezone
import textwrap
from typing import Any


def _ascii_safe(raw: Any) -> str:
    txt = str(raw if raw is not None else "")
    replacements = {
        "\u2014": "--",
        "\u2013": "-",
        "\u2018": "'",
        "\u2019": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2192": "->",
        "\u2022": "*",
    }
    for k, v in replacements.items():
        txt = txt.replace(k, v)
    return txt.encode("latin-1", "replace").decode("latin-1")


def _pdf_escape(text: str) -> str:
    safe = _ascii_safe(text)
    return safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


class _PageBuilder:
    """Builds multi-page standard PDF 1.4 documents with Helvetica & Courier fonts."""

    PAGE_W = 595.0
    PAGE_H = 842.0
    MARGIN_X = 44.0
    TOP_Y = 788.0
    BOTTOM_Y = 56.0
    CONTENT_W = 595.0 - 88.0

    def __init__(self, header_title: str, subtitle: str) -> None:
        self.header_title = header_title
        self.subtitle = subtitle
        self.pages: list[list[str]] = []
        self.y = self.TOP_Y
        self._start_page(first_page=True)

    def _start_page(self, first_page: bool = False) -> None:
        cmds: list[str] = []
        if first_page:
            # Violet header banner (#5B3FD9) + coral accent rule (#FF6B3D)
            cmds.append("0.357 0.247 0.851 rg 36 742 523 68 re f")
            cmds.append("1.000 0.420 0.239 rg 36 738 523 4 re f")
            cmds.append(f"BT /F2 16 Tf 1 1 1 rg 48 784 Td ({_pdf_escape(self.header_title)}) Tj ET")
            cmds.append(f"BT /F1 9.5 Tf 0.94 0.92 1 rg 48 762 Td ({_pdf_escape(self.subtitle)}) Tj ET")
            self.y = 716.0
        else:
            cmds.append("0.94 0.92 1.00 rg 36 802 523 22 re f")
            cmds.append(f"BT /F2 9 Tf 0.357 0.247 0.851 rg 48 809 Td ({_pdf_escape(self.header_title)}) Tj ET")
            self.y = 780.0
        self.pages.append(cmds)

    def _ensure_space(self, needed_pt: float) -> None:
        if self.y - needed_pt < self.BOTTOM_Y:
            self._start_page(first_page=False)

    def section(self, title: str) -> None:
        self._ensure_space(36.0)
        self.y -= 8.0
        bar_y = self.y - 4.0
        self.pages[-1].append(f"0.937 0.918 1.000 rg 42 {bar_y:.1f} 511 19 re f")
        self.pages[-1].append(f"0.357 0.247 0.851 rg 42 {bar_y:.1f} 3 19 re f")
        self.pages[-1].append(
            f"BT /F2 11 Tf 0.110 0.086 0.208 rg 52 {self.y + 1.0:.1f} Td ({_pdf_escape(title)}) Tj ET"
        )
        self.y -= 24.0

    def key_value(self, label: str, value: Any) -> None:
        val_str = str(value if value not in (None, "") else "None")
        wrapped = textwrap.wrap(val_str, width=72) or ["None"]
        self._ensure_space(len(wrapped) * 14.0 + 4.0)
        first = wrapped[0]
        self.pages[-1].append(
            f"BT /F2 9.5 Tf 0.275 0.231 0.439 rg 46 {self.y:.1f} Td ({_pdf_escape(label + ':')}) Tj ET"
        )
        self.pages[-1].append(
            f"BT /F1 9.5 Tf 0.110 0.086 0.208 rg 178 {self.y:.1f} Td ({_pdf_escape(first)}) Tj ET"
        )
        self.y -= 14.0
        for line in wrapped[1:]:
            self._ensure_space(14.0)
            self.pages[-1].append(
                f"BT /F1 9.5 Tf 0.110 0.086 0.208 rg 178 {self.y:.1f} Td ({_pdf_escape(line)}) Tj ET"
            )
            self.y -= 14.0

    def paragraph(self, text: str, *, mono: bool = False, indent: float = 46.0, width: int = 92) -> None:
        font = "/F3" if mono else "/F1"
        size = 8.5 if mono else 9.5
        for raw_line in (text or "").splitlines() or ["(empty)"]:
            wrapped = textwrap.wrap(raw_line, width=width) or [""]
            for line in wrapped:
                self._ensure_space(13.5)
                self.pages[-1].append(
                    f"BT {font} {size} Tf 0.18 0.15 0.28 rg {indent:.1f} {self.y:.1f} Td ({_pdf_escape(line)}) Tj ET"
                )
                self.y -= 13.0

    def bullet(self, text: str) -> None:
        wrapped = textwrap.wrap(text, width=86) or [""]
        for idx, line in enumerate(wrapped):
            self._ensure_space(13.5)
            prefix = "* " if idx == 0 else "  "
            self.pages[-1].append(
                f"BT /F1 9.5 Tf 0.110 0.086 0.208 rg 50 {self.y:.1f} Td ({_pdf_escape(prefix + line)}) Tj ET"
            )
            self.y -= 13.5

    def spacer(self, pts: float = 6.0) -> None:
        self.y -= pts

    def finalize_bytes(self) -> bytes:
        total = len(self.pages)
        objects: list[bytes] = []

        # Obj 1: Catalog, Obj 2: Pages, Obj 3-5: Fonts
        objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
        page_obj_nums = [6 + idx * 2 + 1 for idx in range(total)]
        kids_str = " ".join(f"{num} 0 R" for num in page_obj_nums)
        objects.append(f"<< /Type /Pages /Count {total} /Kids [{kids_str}] >>".encode("ascii"))
        objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
        objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
        objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")

        for idx, cmds in enumerate(self.pages):
            footer = (
                f"0.85 0.82 0.94 rg 36 40 523 1 re f\n"
                f"BT /F1 8.5 Tf 0.45 0.42 0.56 rg 42 26 Td "
                f"({_pdf_escape(f'AgentsAtMe Complete Agent Reference Report  |  Page {idx + 1} of {total}')}) Tj ET"
            )
            stream_data = ("\n".join(cmds) + "\n" + footer).encode("latin-1", "replace")
            content_obj_num = 6 + idx * 2
            objects.append(
                f"<< /Length {len(stream_data)} >>\nstream\n".encode("ascii")
                + stream_data
                + b"\nendstream"
            )
            objects.append(
                (
                    f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
                    f"/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> "
                    f"/Contents {content_obj_num} 0 R >>"
                ).encode("ascii")
            )

        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets: list[int] = [0]
        for idx, obj_body in enumerate(objects, start=1):
            offsets.append(len(out))
            out.extend(f"{idx} 0 obj\n".encode("ascii"))
            out.extend(obj_body)
            out.extend(b"\nendobj\n")

        xref_pos = len(out)
        out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
        out.extend(b"0000000000 65535 f \n")
        for off in offsets[1:]:
            out.extend(f"{off:010d} 00000 n \n".encode("ascii"))

        out.extend(
            (
                f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
                f"startxref\n{xref_pos}\n%%EOF\n"
            ).encode("ascii")
        )
        return bytes(out)


def build_deleted_agent_report_pdf(snapshot: dict[str, Any]) -> bytes:
    """Render a comprehensive reference PDF documenting a deleted agent for archival reuse."""
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    agent_name = str(snapshot.get("name", "Unnamed Agent"))
    org_name = str(snapshot.get("organization_name", "Workspace"))

    pdf = _PageBuilder(
        header_title=f"Agent Archive Report: {agent_name}",
        subtitle=f"Organization: {org_name}  |  Deleted & Archived: {now_iso}  |  Archive ID: {snapshot.get('archive_id', '-')}",
    )

    # 1. Identity & Ownership
    pdf.section("1. Agent Overview, Purpose & Ownership")
    pdf.key_value("Agent Name", agent_name)
    pdf.key_value("Agent ID", snapshot.get("agent_id"))
    pdf.key_value("Department", snapshot.get("department_name") or snapshot.get("department_id"))
    pdf.key_value("Why It Was Made", snapshot.get("purpose") or snapshot.get("description") or "N/A")
    pdf.key_value("Description", snapshot.get("description") or "N/A")
    pdf.key_value(
        "Created By",
        f"{snapshot.get('creator_name') or 'Workspace User'} ({snapshot.get('creator_email') or 'N/A'}) on {snapshot.get('created_at', 'N/A')}",
    )
    pdf.key_value("Deleted By", f"{snapshot.get('deleted_by_name')} ({snapshot.get('deleted_by_email')})")
    pdf.key_value("Status Before Delete", snapshot.get("status"))
    pdf.key_value("Availability", "Active" if snapshot.get("is_available", True) else "Paused")
    pdf.key_value("Allowed Roles", ", ".join(snapshot.get("allowed_roles") or ["All Roles"]))
    if snapshot.get("approver_name") or snapshot.get("approved_at"):
        pdf.key_value(
            "IT Verification",
            f"Approved by {snapshot.get('approver_name') or 'IT Verifier'} on {snapshot.get('approved_at')}",
        )
        if snapshot.get("clearance_hash"):
            pdf.key_value("SHA-256 Clearance", snapshot.get("clearance_hash"))
    else:
        pdf.key_value("IT Verification", "Not IT-certified before deletion")

    # 2. Workflow, Instructions & Node Connections
    pdf.section("2. How It Works, Instructions & Workflow Connections")
    pdf.key_value("Active Version", f"v{snapshot.get('active_version_number', 1)}")
    pdf.key_value("Local AI Model", snapshot.get("model_preference") or "qwen3:8b")
    pdf.key_value("Enabled Tools", ", ".join(snapshot.get("allowed_tools") or []))
    pdf.key_value(
        "Guardrails",
        f"Citations: {snapshot.get('require_citations')} | Zero-Egress: {snapshot.get('enforce_zero_egress')} | Human Sign-off: {snapshot.get('require_human_approval')}",
    )
    pdf.spacer(4)
    pdf.key_value("System Instructions", "")
    pdf.paragraph(snapshot.get("system_instructions") or "(No custom instructions)")

    nodes = snapshot.get("nodes") or []
    edges = snapshot.get("edges") or []
    node_label_map = {n.get("id"): n.get("label") or n.get("node_type") for n in nodes}

    pdf.spacer(4)
    pdf.key_value("Workflow Steps", f"{len(nodes)} block(s)")
    if nodes:
        for idx, n in enumerate(nodes, start=1):
            pdf.bullet(f"Step {idx}: {n.get('label')} [type: {n.get('node_type')}, id: {n.get('id')}]")
    else:
        pdf.bullet("No custom visual nodes saved (default tool pipeline used).")

    pdf.spacer(4)
    pdf.key_value("Workflow Connections", f"{len(edges)} connection(s)")
    if edges:
        for e in edges:
            src = node_label_map.get(e.get("source"), e.get("source"))
            dst = node_label_map.get(e.get("target"), e.get("target"))
            pdf.bullet(f"{src} ({e.get('source')}) -> {dst} ({e.get('target')})")
    else:
        pdf.bullet("No explicit node-to-node links defined.")

    # 3. Knowledge Base Files & DuckDB Schemas
    files = snapshot.get("knowledge_files") or []
    pdf.section(f"3. Private Knowledge Base Files ({len(files)})")
    if not files:
        pdf.bullet("No files were attached to this agent.")
    else:
        for f in files:
            schema_cols = ", ".join(
                f"{c.get('column')} ({c.get('type')})" for c in (f.get("schema") or [])
            )
            detail = (
                f"DuckDB Table: {f.get('duckdb_table')} ({f.get('row_count', 0)} rows) | Columns: {schema_cols}"
                if f.get("duckdb_table")
                else f"Sections indexed: {f.get('chunk_count', 0)} | SHA-256: {str(f.get('sha256_hash', ''))[:16]}..."
            )
            pdf.bullet(
                f"{f.get('filename')} ({f.get('file_type')}, {f.get('file_size_bytes', 0)} bytes) -- {detail}"
            )

    # 4. Connected Automations & LAN Mesh Topology
    watch_folders = snapshot.get("watch_folders") or []
    schedules = snapshot.get("schedules") or []
    workers = snapshot.get("lan_workers") or []
    pdf.section("4. Connected Automations & LAN Network Hardware")
    pdf.key_value("Watch Folders", f"{len(watch_folders)} linked folder(s)")
    for wf in watch_folders:
        pdf.bullet(f"Watch '{wf.get('name')}': {wf.get('local_path')} (ingested {wf.get('files_ingested', 0)} files)")
    pdf.key_value("Scheduled Automations", f"{len(schedules)} schedule(s)")
    for sc in schedules:
        pdf.bullet(
            f"Schedule '{sc.get('name')}' every {sc.get('interval_minutes')} min (query: {sc.get('default_query')})"
        )
    pdf.key_value("Org LAN Workers", f"{len(workers)} paired node(s)")
    for w in workers:
        pdf.bullet(
            f"{w.get('node_name')} [{w.get('ip_address')}] -- status={w.get('status')}, RAM={w.get('ram_total_gb')} GB, tools={', '.join(w.get('capabilities') or [])}"
        )

    # 5. Analytics & Version History
    analytics = snapshot.get("analytics") or {}
    versions = snapshot.get("versions") or []
    recent_runs = snapshot.get("recent_runs") or []
    pdf.section("5. Execution Analytics & Version Changelog")
    pdf.key_value(
        "Run Totals",
        f"Total: {analytics.get('total_runs', 0)} | Completed: {analytics.get('completed_runs', 0)} | Failed: {analytics.get('failed_runs', 0)} | Citations Cited: {analytics.get('total_citations', 0)}",
    )
    if versions:
        pdf.spacer(2)
        pdf.key_value("Version History", f"{len(versions)} snapshot(s)")
        for v in versions[:10]:
            cert = " [IT Certified]" if v.get("it_certified") else ""
            pdf.bullet(f"v{v.get('version_number')}{cert}: {v.get('diff_summary')} ({v.get('created_at')})")
    if recent_runs:
        pdf.spacer(2)
        pdf.key_value("Recent Queries", f"Last {min(len(recent_runs), 5)} runs")
        for r in recent_runs[:5]:
            pdf.bullet(f"[{r.get('status')}] {r.get('query')} ({r.get('created_at')})")

    return pdf.finalize_bytes()
