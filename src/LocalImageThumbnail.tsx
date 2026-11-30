export function LocalImageThumbnail({ href, label }: { href: string; label: string }) {
    return (
        <span className="image-thumbnail local-image-thumbnail">
            <a href={href} aria-label={label} target="_blank" rel="noopener noreferrer">
                <img src={href} alt={label} loading="lazy" decoding="async" />
                <span>{label}</span>
            </a>
        </span>
    );
}
