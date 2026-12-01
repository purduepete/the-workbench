import { useState } from 'react';
import { ImageViewer } from './OneDriveThumbnail';
import type { OneDriveImage } from './OneDriveThumbnail';

export function LocalImageThumbnail({ href, label }: { href: string; label: string }) {
    const [viewing, setViewing] = useState<OneDriveImage | null>(null);
    return (
        <span className="image-thumbnail local-image-thumbnail">
            <a
                href={href}
                aria-label={label}
                aria-haspopup="dialog"
                onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const image = event.currentTarget.querySelector('img');
                    setViewing({
                        url: href,
                        width: image?.naturalWidth || undefined,
                        height: image?.naturalHeight || undefined,
                    });
                }}
            >
                <img src={href} alt={label} loading="lazy" decoding="async" />
                <span>{label}</span>
            </a>
            {viewing && (
                <ImageViewer
                    label={label}
                    ratio={viewing.width && viewing.height ? viewing.width / viewing.height : 4 / 3}
                    image={viewing}
                    onClose={() => setViewing(null)}
                />
            )}
        </span>
    );
}
