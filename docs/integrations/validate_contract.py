"""Run offline with Python 3.10+, openapi-spec-validator and jsonschema[format]."""
import json
from pathlib import Path
from jsonschema import Draft202012Validator, FormatChecker
from openapi_spec_validator import validate

spec = json.loads(Path(__file__).with_name("openapi.json").read_text(encoding="utf-8"))
validate(spec)
schemas = spec["components"]["schemas"]
count = 0


def check(name, instance, valid=True):
    global count
    validator = Draft202012Validator(
        {"$ref": "#/components/schemas/" + name, "components": spec["components"]},
        format_checker=FormatChecker(),
    )
    errors = list(validator.iter_errors(instance))
    if valid == bool(errors):
        raise AssertionError((name, errors[0].message if errors else "accepted invalid payload"))
    count += 1


def sample(name):
    return schemas[name]["examples"][0]


for key, schema in schemas.items():
    for item in schema.get("examples", []):
        check(key, item)

for report in ["CmaPending", "CmaReady", "CmaUnavailable", "PropertyPending", "PropertyReady"]:
    check("Report", sample(report))

check("CmaOrder", {"propertyId": "user_property_1"})
for forbidden in ["journeyId", "organisationId", "entitlement", "role", "provider", "userId"]:
    check("CmaOrder", {**sample("CmaOrder"), forbidden: "override"}, False)
check("PropertyOrder", {"propertyId": "prop_1", "product": "cma"}, False)
check("Report", {**sample("CmaReady"), "provider": "landchecker"}, False)
check("Report", {**sample("CmaReady"), "delivery": "structured"}, False)
check("Report", {**sample("CmaPending"), "downloadUrl": "https://example.org"}, False)
check("SignatureOrder", {k: v for k, v in sample("SignatureOrder").items() if k != "quoteVersionId"}, False)
check("SignatureOrder", {**sample("SignatureOrder"), "totalAudCents": 49.75}, False)
check("Signature", {**sample("Signature"), "status": "completed"}, False)
check("CheckOrder", {**sample("CheckOrder"), "passport": "sensitive"}, False)
check("Check", {**sample("Check"), "screening": "sensitive"}, False)
check("Review", {**sample("Review"), "decision": "auto_pass"}, False)
check("Launch", {**sample("Launch"), "url": "http://example.org"}, False)
check("TrackOrder", {k: v for k, v in sample("TrackOrder").items() if k != "consentRecordId"}, False)
check("TrackOrder", {**sample("TrackOrder"), "practitionerPartyId": "lawyer_1"}, False)
check("RecordMilestone", {k: v for k, v in sample("RecordMilestone").items() if k != "scheduledAt"}, False)
check("RecordMilestone", {**sample("RecordMilestone"), "kind": "funds_received"}, False)
check("RecordMilestone", {**sample("RecordMilestone"), "source": "pexa"}, False)
check("AdapterEvent", {**sample("AdapterEvent"), "rawPayload": {}}, False)
for provider, required in [("Annature", "envelope_id"), ("Docusign", "data"), ("BronId", "trace")]:
    name = provider + "Delivery"
    check(name, {k: v for k, v in sample(name).items() if k != required}, False)
    check(name, sample("AdapterEvent"), False)
    path = "/hooks/" + provider.lower() + "/{connectionId}"
    body = spec["paths"][path]["post"]["requestBody"]["content"]["application/json"]
    assert body["schema"]["$ref"] == "#/components/schemas/" + name

paths = spec["paths"]
for path, operations in paths.items():
    for method, operation in operations.items():
        security = operation.get("security", spec["security"])
        assert security and all(security)
        if path.startswith("/hooks/"):
            assert security != spec["security"]
        else:
            assert security == [{"Session": []}, {"Legacy": []}]
            if method == "post":
                assert {"$ref": "#/components/parameters/IdempotencyKey"} in operation["parameters"]
assert "/reports/cma" in paths and "post" in paths["/reports/cma"]
print(f"OpenAPI valid. {sum(map(len, paths.values()))} operations, {len(schemas)} schemas, "
      f"{count} payload checks passed. Authentication declarations checked. No live calls.")
