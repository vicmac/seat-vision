import {
  ANTI_BAN_DISCLAIMER_TITLE,
  ANTI_BAN_DISCLAIMER_TEXT,
} from '../../core/settings';

export interface DisclaimerBannerProps {
  accepted: boolean;
  onAccept: () => void;
  compact?: boolean;
}

export function DisclaimerBanner({
  accepted,
  onAccept,
  compact = false,
}: DisclaimerBannerProps) {
  if (accepted && compact) {
    return null;
  }

  return (
    <div className="vsi-disclaimer-banner" role="alert">
      <div className="vsi-disclaimer-header">
        <h4 className="vsi-disclaimer-title">
          <span className="vsi-pill vsi-pill-warning">[WARNING]</span>
          <span>{ANTI_BAN_DISCLAIMER_TITLE}</span>
        </h4>
        {accepted && (
          <span className="vsi-pill vsi-pill-ready">[ACKNOWLEDGED]</span>
        )}
      </div>
      <p className="vsi-disclaimer-text">{ANTI_BAN_DISCLAIMER_TEXT}</p>
      {!accepted && (
        <div className="vsi-disclaimer-footer">
          <button
            type="button"
            className="vsi-btn vsi-btn-warning"
            onClick={onAccept}
          >
            I Understand & Accept the Risk
          </button>
        </div>
      )}
    </div>
  );
}
