# Simplified Authentication Integration Guide

## Overview

The authentication system now supports a **simplified multi-step flow** where users don't need to manually enter a `universityId`. Instead, the backend determines which universities are available based on the user's email.

---

## 🎯 Why This Change?

**Problem:** Requiring users to enter a database ObjectId (`universityId`) is not user-friendly.

**Solution:** Multi-step authentication flow:
1. User enters email
2. Backend returns available universities
3. User selects university (if multiple)
4. User completes registration/login

---

## 📋 New API Endpoint

### `POST /api/v1/auth/check-email`

Get the universities allowed for the email domain.

**Request:**
```json
{
  "email": "john@gmail.com"
}
```

**Response (Multiple Universities Allowed):**
```json
{
  "success": true,
  "data": {
    "universities": [
      {
        "id": "674a8f9e1234567890abcdef",
        "name": "Jimma University",
        "shortName": "JU",
        "logo": null
      },
      {
        "id": "674a8f9e1234567890abcdeg",
        "name": "Addis Ababa University",
        "shortName": "AAU",
        "logo": null
      }
    ]
  }
}
```

**Response (Single University Allowed):**
```json
{
  "success": true,
  "data": {
    "universities": [
      {
        "id": "674a8f9e1234567890abcdef",
        "name": "Jimma University",
        "shortName": "JU",
        "logo": null
      }
    ]
  }
}
```

---

## 🔄 Frontend Integration

### Registration Flow

```javascript
// Step 1: Get allowed universities
const checkEmailResponse = await fetch('/api/v1/auth/check-email', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: userEmail })
});

const checkEmailData = await checkEmailResponse.json();
const { universities } = checkEmailData.data;

// Step 2: User selects university
let selectedUniversityId;

if (universities.length === 0) {
  showError('No universities allow this email domain.');
  return;
}

if (universities.length === 1) {
  // Auto-select if only one university
  selectedUniversityId = universities[0].id;
} else {
  // Show university selection UI
  selectedUniversityId = await showUniversitySelector(universities);
}

// Step 3: Complete registration with universityId
const registerResponse = await fetch('/api/v1/auth/register', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: userEmail,
    password: userPassword,
    fullName: userFullName,
    universityId: selectedUniversityId // Now we have the ID!
  })
});
```

### Login Flow

```javascript
// Step 1: Get allowed universities
const checkEmailResponse = await fetch('/api/v1/auth/check-email', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: userEmail })
});

const checkEmailData = await checkEmailResponse.json();
const { universities } = checkEmailData.data;

if (universities.length === 0) {
  showError('No universities allow this email domain.');
  return;
}

// Step 2: User selects university (if multiple)
let selectedUniversityId;

if (universities.length === 1) {
  selectedUniversityId = universities[0].id;
} else {
  selectedUniversityId = await showUniversitySelector(universities);
}

// Step 3: Login with universityId
const loginResponse = await fetch('/api/v1/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: userEmail,
    password: userPassword,
    universityId: selectedUniversityId // Now we have the ID!
  })
});
```

### Forgot Password Flow

```javascript
// Step 1: Check email and get universities
const checkEmailResponse = await fetch('/api/v1/auth/check-email', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: userEmail })
});

const checkEmailData = await checkEmailResponse.json();
const { universities } = checkEmailData.data;

if (universities.length === 0) {
  // No universities are available, so registration cannot proceed.
  showError('No universities allow this email domain.');
  return;
}

// Step 2: User selects university (if multiple)
let selectedUniversityId;

if (universities.length === 1) {
  selectedUniversityId = universities[0].id;
} else {
  selectedUniversityId = await showUniversitySelector(universities);
}

// Step 3: Request password reset with universityId
const forgotPasswordResponse = await fetch('/api/v1/auth/forgot-password', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: userEmail,
    universityId: selectedUniversityId
  })
});
```

---

## 🎨 UI Components Needed

### University Selector Component

```jsx
function UniversitySelector({ universities, onSelect }) {
  return (
    <div className="university-selector">
      <h3>Select Your University</h3>
      {universities.map(uni => (
        <button
          key={uni.id}
          onClick={() => onSelect(uni.id)}
          className="university-option"
        >
          {uni.logo && <img src={uni.logo} alt={uni.name} />}
          <div>
            <h4>{uni.name}</h4>
            {uni.shortName && <span>{uni.shortName}</span>}
          </div>
        </button>
      ))}
    </div>
  );
}
```

---

## 🔒 Security Features

✅ **Account Enumeration Prevention**
- Returns universities even for non-existent emails
- Generic messages prevent revealing account existence

✅ **Multi-Tenancy Support**
- Same email can exist in multiple universities
- Each university gets isolated authentication

✅ **Email Domain Validation**
- Universities can restrict to specific domains (@stanford.edu)
- Or allow personal emails (Gmail, Yahoo, etc.)

✅ **Rate Limiting**
- `/check-email` endpoint is rate-limited
- Prevents email enumeration attacks

---

## 📊 Database Setup

### Create Sample Universities

```javascript
// Run this once to seed universities
db.universities.insertMany([
  {
    name: "Jimma University",
    shortName: "JU",
    emailDomain: "ju.edu.et", // Canonical field (singular)
    country: "Ethiopia",
    website: "https://www.ju.edu.et",
    requestExpiryDays: 90,
    isActive: true,
    settings: {
      allowPersonalEmails: true, // Allows Gmail, Yahoo, etc.
      requireEmailVerification: true,
      allowedRoles: ["student", "moderator"]
    }
  },
  {
    name: "Addis Ababa University",
    shortName: "AAU",
    emailDomain: "aau.edu.et", // Canonical field (singular)
    country: "Ethiopia",
    website: "https://www.aau.edu.et",
    requestExpiryDays: 90,
    isActive: true,
    settings: {
      allowPersonalEmails: false, // Requires university email
      requireEmailVerification: true,
      allowedRoles: ["student", "moderator"]
    }
  }
]);
```

---

## 🧪 Testing the Flow

### Test Registration

```bash
# Step 1: Check email
curl -X POST http://localhost:5000/api/v1/auth/check-email \
  -H "Content-Type: application/json" \
  -d '{"email": "john@gmail.com"}'

# Step 2: Register with returned universityId
curl -X POST http://localhost:5000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "john@gmail.com",
    "password": "SecurePass123!",
    "fullName": "John Doe",
    "universityId": "674a8f9e1234567890abcdef"
  }'
```

### Test Login

```bash
# Step 1: Check email
curl -X POST http://localhost:5000/api/v1/auth/check-email \
  -H "Content-Type: application/json" \
  -d '{"email": "john@gmail.com"}'

# Step 2: Verify the email using the token from the email/service.
# The mailbox owner chooses the password at redemption; it replaces the
# password supplied during registration.
curl -X POST http://localhost:5000/api/v1/auth/verify-email \
  -H "Content-Type: application/json" \
  -d '{"token": "VERIFICATION_TOKEN", "password": "SecurePass123!"}'

# Step 3: Login with the returned universityId
curl -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "john@gmail.com",
    "password": "SecurePass123!",
    "universityId": "674a8f9e1234567890abcdef"
  }'
```

---

## ✅ Benefits

1. **User-Friendly** - No manual ObjectId entry required
2. **Flexible** - Supports both university and personal emails
3. **Secure** - Prevents account enumeration
4. **Scalable** - Works with any number of universities
5. **Additive Discovery** - Existing registration/login still require `universityId`

---

## 📝 Migration Notes

The `/check-email` endpoint is additive and helps frontends determine the `universityId` before calling registration/login:
- `POST /auth/register` requires `universityId`
- `POST /auth/login` requires `universityId`
- `POST /auth/forgot-password` requires `universityId`

Refresh/logout transport has changed: the refresh token is now an HttpOnly cookie and `POST /auth/refresh` / `POST /auth/logout` require `X-CSRF-Token`. The access token is still returned in JSON and must be kept in memory.

---

## 🚀 Next Steps for Frontend Team

1. **Implement `/check-email` call** at the start of registration/login flows
2. **Build University Selector UI** for cases where multiple universities are returned
3. **Handle edge cases:**
   - No universities allow the email domain
   - User cancels university selection
   - API errors during email check
4. **Update form validation** to show appropriate messages
5. **Add loading states** for async university lookup

---

## 💡 Tips

- **Cache university selection** for better UX (remember last selected)
- **Show university logo** in the selector for visual recognition
- **Auto-select** if only one university is available
- **Validate email format** on frontend before calling `/check-email`
- **Handle offline mode** gracefully

---

Questions? Contact the backend team! 🎉
