import { useEffect, useRef, useState } from "react";

type Selection = { path: string; scope: "episode" | "run"; label: string };
export function DeleteDialog({
  selection,
  onClose,
  onDeleted,
}: {
  selection: Selection;
  onClose: () => void;
  onDeleted: (recovery: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/recordings?${new URLSearchParams({ path: selection.path, scope: selection.scope })}`,
        { method: "DELETE", headers: { "X-Reward-Shaper": "local-viewer" } },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.detail ?? "删除失败，请刷新后重试。");
      onDeleted(data.recovery);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="delete-dialog"
      aria-labelledby="delete-title"
      aria-describedby="delete-description"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="delete-title">
        {selection.scope === "run" ? "删除整组录制？" : "删除这个 bag？"}
      </h2>
      <p className="delete-label">{selection.label}</p>
      <p id="delete-description">
        {selection.scope === "run"
          ? "该组全部回合和配套文件"
          : "所选 MCAP 文件"}
        将移出目录，保存在本地 .trash 回收目录中。
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button autoFocus disabled={busy} onClick={onClose}>
          取消
        </button>
        <button className="danger" disabled={busy} onClick={remove}>
          {busy ? "正在删除…" : "确认删除"}
        </button>
      </div>
    </dialog>
  );
}
