/* This utility normalizes MediaPipe hand landmarks (single or dual hand) and computes geometric features (joint angles + inter-fingertip distances + inter-hand wrist vector). */

export const FEATURE_COUNT = 191;
export const PREPROCESSING_VERSION = "dual-hand-pose-191-v1";

function dist3D(p1, p2) {
    const dx = p1.x - p2.x;
    const dy = p1.y - p2.y;
    const dz = p1.z - p2.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function angle3D(p1, p2, p3) {
    const v1 = { x: p1.x - p2.x, y: p1.y - p2.y, z: p1.z - p2.z };
    const v2 = { x: p3.x - p2.x, y: p3.y - p2.y, z: p3.z - p2.z };

    const dot = v1.x * v2.x + v1.y * v2.y + v1.z * v2.z;
    const mag1 = Math.sqrt(v1.x * v1.x + v1.y * v1.y + v1.z * v1.z);
    const mag2 = Math.sqrt(v2.x * v2.x + v2.y * v2.y + v2.z * v2.z);

    if (mag1 === 0 || mag2 === 0) return 0;
    const cosAngle = Math.max(-1.0, Math.min(1.0, dot / (mag1 * mag2)));
    return Math.acos(cosAngle) / Math.PI;
}

/**
 * Extracts 88 geometric features for a single 21-landmark hand.
 */
export const preprocessLandmarks = (landmarks) => {
    if (!landmarks || landmarks.length !== 21) {
        return null;
    }

    const wrist = landmarks[0];
    const normalized = landmarks.map(lm => ({
        x: lm.x - wrist.x,
        y: lm.y - wrist.y,
        z: lm.z - wrist.z
    }));

    let maxVal = 0;
    normalized.forEach(lm => {
        maxVal = Math.max(maxVal, Math.abs(lm.x), Math.abs(lm.y), Math.abs(lm.z));
    });
    if (maxVal === 0) maxVal = 1;

    const features = [];
    normalized.forEach(lm => {
        features.push(lm.x / maxVal);
        features.push(lm.y / maxVal);
        features.push(lm.z / maxVal);
    });

    // 15 Finger Joint Angles
    features.push(angle3D(normalized[1], normalized[2], normalized[3]));
    features.push(angle3D(normalized[2], normalized[3], normalized[4]));
    features.push(angle3D(normalized[0], normalized[1], normalized[2]));

    features.push(angle3D(normalized[0], normalized[5], normalized[6]));
    features.push(angle3D(normalized[5], normalized[6], normalized[7]));
    features.push(angle3D(normalized[6], normalized[7], normalized[8]));

    features.push(angle3D(normalized[0], normalized[9], normalized[10]));
    features.push(angle3D(normalized[9], normalized[10], normalized[11]));
    features.push(angle3D(normalized[10], normalized[11], normalized[12]));

    features.push(angle3D(normalized[0], normalized[13], normalized[14]));
    features.push(angle3D(normalized[13], normalized[14], normalized[15]));
    features.push(angle3D(normalized[14], normalized[15], normalized[16]));

    features.push(angle3D(normalized[0], normalized[17], normalized[18]));
    features.push(angle3D(normalized[17], normalized[18], normalized[19]));
    features.push(angle3D(normalized[18], normalized[19], normalized[20]));

    // 10 Inter-Fingertip Distances
    const fingertips = [4, 8, 12, 16, 20];
    const palmScale = dist3D(normalized[0], normalized[9]) || 1.0;

    for (let i = 0; i < fingertips.length; i++) {
        for (let j = i + 1; j < fingertips.length; j++) {
            const d = dist3D(normalized[fingertips[i]], normalized[fingertips[j]]) / palmScale;
            features.push(Math.min(d, 3.0) / 3.0);
        }
    }

    return features; // 88 floats
};

/**
 * Extracts a 191-element dual-hand + face/upper-body spatial feature vector:
 * - [0..87]:   Left Hand (88 features, zero-padded if absent)
 * - [88..175]: Right Hand (88 features, zero-padded if absent)
 * - [176..178]: Relative (dx, dy, dz) from Left Wrist to Right Wrist
 * - [179..190]: 12 Hand-to-Face/Ear/Mouth spatial vectors (6 for Left Wrist, 6 for Right Wrist)
 */
export const preprocessTwoHands = (landmarksList, handednessesList, poseLandmarks = null) => {
    if (!landmarksList || landmarksList.length === 0) {
        return null;
    }

    let leftHand = null;
    let rightHand = null;

    for (let i = 0; i < landmarksList.length; i++) {
        const lms = landmarksList[i];
        const label = handednessesList?.[i]?.[0]?.categoryName || handednessesList?.[i]?.[0]?.displayName;

        if (label === "Left" && !leftHand) {
            leftHand = lms;
        } else if (label === "Right" && !rightHand) {
            rightHand = lms;
        } else if (!leftHand) {
            leftHand = lms;
        } else if (!rightHand) {
            rightHand = lms;
        }
    }

    const leftFeatures = leftHand ? preprocessLandmarks(leftHand) : new Array(88).fill(0);
    const rightFeatures = rightHand ? preprocessLandmarks(rightHand) : new Array(88).fill(0);

    // Relative inter-hand wrist vector (dx, dy, dz)
    let relVector = [0, 0, 0];
    if (leftHand && rightHand) {
        const lWrist = leftHand[0];
        const rWrist = rightHand[0];
        const lPalm = dist3D(leftHand[0], leftHand[9]);
        const rPalm = dist3D(rightHand[0], rightHand[9]);
        const avgPalm = (lPalm + rPalm) / 2 || 1.0;

        const clampNorm = (val) => Math.max(-1.0, Math.min(1.0, val / (avgPalm * 6.0)));
        relVector = [
            clampNorm(rWrist.x - lWrist.x),
            clampNorm(rWrist.y - lWrist.y),
            clampNorm(rWrist.z - lWrist.z)
        ];
    }

    // 12 Hand-to-Face/Ear/Mouth spatial features
    const faceSpatial = new Array(12).fill(0);
    if (poseLandmarks && poseLandmarks.length >= 13) {
        const nose = poseLandmarks[0];
        const leftEar = poseLandmarks[7];
        const rightEar = poseLandmarks[8];
        const mouthCenter = {
            x: (poseLandmarks[9].x + poseLandmarks[10].x) / 2,
            y: (poseLandmarks[9].y + poseLandmarks[10].y) / 2
        };
        const shoulderDx = poseLandmarks[11].x - poseLandmarks[12].x;
        const shoulderDy = poseLandmarks[11].y - poseLandmarks[12].y;
        const shoulderSpan = Math.sqrt(shoulderDx * shoulderDx + shoulderDy * shoulderDy);
        const earDx = leftEar.x - rightEar.x;
        const earDy = leftEar.y - rightEar.y;
        const scaleRef = shoulderSpan > 0.05 ? shoulderSpan : (Math.sqrt(earDx * earDx + earDy * earDy) * 2.2 || 1.0);

        const normAnchor = (val) => Math.max(-1.0, Math.min(1.0, val / scaleRef));

        if (leftHand) {
            const lw = leftHand[0];
            faceSpatial[0] = normAnchor(lw.x - mouthCenter.x);
            faceSpatial[1] = normAnchor(lw.y - mouthCenter.y);
            faceSpatial[2] = normAnchor(lw.x - leftEar.x);
            faceSpatial[3] = normAnchor(lw.y - leftEar.y);
            faceSpatial[4] = normAnchor(lw.x - nose.x);
            faceSpatial[5] = normAnchor(lw.y - nose.y);
        }
        if (rightHand) {
            const rw = rightHand[0];
            faceSpatial[6] = normAnchor(rw.x - mouthCenter.x);
            faceSpatial[7] = normAnchor(rw.y - mouthCenter.y);
            faceSpatial[8] = normAnchor(rw.x - rightEar.x);
            faceSpatial[9] = normAnchor(rw.y - rightEar.y);
            faceSpatial[10] = normAnchor(rw.x - nose.x);
            faceSpatial[11] = normAnchor(rw.y - nose.y);
        }
    }

    return [...leftFeatures, ...rightFeatures, ...relVector, ...faceSpatial]; // 191 floats
};
