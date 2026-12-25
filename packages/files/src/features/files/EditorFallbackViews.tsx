import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@thock/ui/components/base/empty-state";
import { ImageLightbox } from "@thock/ui/components/base/image-lightbox";
import { dataUrlBytes, imageMetaText } from "@thock/ui/utils/image-meta";

function EditorHeader({ name, meta }: { name: string; meta?: string }) {
  return (
    <div className="flex h-10 shrink-0 items-center border-b border-border-button-default px-3">
      <span className="truncate text-body-medium text-text-primary">{name}</span>
      {meta && (
        <span className="ml-3 shrink-0 whitespace-nowrap text-caption-1-medium text-text-tertiary">
          {meta}
        </span>
      )}
    </div>
  );
}

/** `header` takes the place of the name row. */
export function ImageFileView({ name, dataUrl, header }: { name: string; dataUrl: string | null; header?: ReactNode }) {
  const { t } = useTranslation();
  // Tagged with the URL so a stale decode never leaks into the next file
  // when the view switches without remounting.
  const [dims, setDims] = useState<{ url: string; width: number; height: number } | null>(null);
  const [zoomOpen, setZoomOpen] = useState(false);
  const current = dims && dims.url === dataUrl ? dims : null;
  const meta = imageMetaText({
    width: current?.width,
    height: current?.height,
    size: dataUrl ? (dataUrlBytes(dataUrl) ?? undefined) : undefined,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header ?? <EditorHeader name={name} meta={meta} />}
      <EmptyState className="overflow-auto bg-background-secondary-default p-4">
        {dataUrl ? (
          <PlainButton
            onClick={() => setZoomOpen(true)}
            aria-label={name}
            title={t("chat.zoomIn")}
            className="cursor-zoom-in"
          >
            <img
              src={dataUrl}
              alt={name}
              onLoad={(e) =>
                setDims({
                  url: dataUrl,
                  width: e.currentTarget.naturalWidth,
                  height: e.currentTarget.naturalHeight,
                })
              }
              className="max-h-full max-w-full object-contain"
            />
          </PlainButton>
        ) : (
          <p className="text-body-medium text-text-tertiary">{t("files.imageTooLarge")}</p>
        )}
      </EmptyState>
      {zoomOpen && dataUrl && (
        <ImageLightbox src={dataUrl} name={name} onClose={() => setZoomOpen(false)} />
      )}
    </div>
  );
}

export function BinaryFileView({ name, header }: { name: string; header?: ReactNode }) {
  const { t } = useTranslation();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header ?? <EditorHeader name={name} />}
      <EmptyState className="p-6">
        <p className="text-body-medium text-text-tertiary">{t("files.binaryFile")}</p>
      </EmptyState>
    </div>
  );
}
