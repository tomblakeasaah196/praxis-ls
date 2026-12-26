/**
 * What the extra-charge API answers, taken from the service itself on 26/12/2026:
 * two 40' HC on Maersk, unloaded at Kribi on 01/12/2026, tried on 31/12/2026.
 * Maersk and Douala have their own rates; MSC borrows Maersk's, and those of
 * Kribi are not confirmed.
 */
import type { Estimate, Question, Rates } from "@/lib/extra-charges";

export const HC40 = "f5b435f0-c03d-42f0-98b9-a6fff8ac9182";
export const containerTypes = [
  { ref_id: HC40, kind: "CONTAINER_TYPE", code: "FT40HC", name_en: "40' HC", name_fr: "40' HC", extra: { size: "40HC", family: "DRY" }, is_active: true },
];

export const rates: Rates = {
  "zones": [
    {
      "port_country": "CM",
      "zone_code": "CITY",
      "name": "Douala or Kribi",
      "name_fr": "Douala ou Kribi"
    },
    {
      "port_country": "CM",
      "zone_code": "CENTRE",
      "name": "Centre and South",
      "name_fr": "Centre et Sud"
    },
    {
      "port_country": "CM",
      "zone_code": "EAST_WEST",
      "name": "East and West",
      "name_fr": "Est et Ouest"
    },
    {
      "port_country": "CM",
      "zone_code": "NORTH",
      "name": "North",
      "name_fr": "Nord"
    },
    {
      "port_country": "CM",
      "zone_code": "TD",
      "name": "Chad (transit)",
      "name_fr": "Tchad (transit)"
    },
    {
      "port_country": "CM",
      "zone_code": "CF",
      "name": "Central African Republic (transit)",
      "name_fr": "République centrafricaine (transit)"
    }
  ],
  "lines": [
    {
      "rate_provider_id": "e2ea9af0-b1b3-4905-9f60-76b74519b657",
      "name": "Maersk",
      "country": "CM",
      "status": "OWN",
      "own": true,
      "is_estimate": false,
      "effective_from": "2024-01-25",
      "source_name": "Maersk, Cameroon import, 25/01/2024",
      "source_url": "https://www.maersk.com/local-information/imea/cameroon/import",
      "borrowed_from": null,
      "saved_at": "2026-12-26T11:45:14.628Z",
      "saved_by": null,
      "body": {
        "free": [
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "CITY",
            "empty": {
              "DRY": 2,
              "REEFER": 2,
              "SPECIAL": 2
            }
          },
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "CENTRE",
            "empty": {
              "DRY": 4,
              "REEFER": 2,
              "SPECIAL": 4
            }
          },
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "EAST_WEST",
            "empty": {
              "DRY": 5,
              "REEFER": 2,
              "SPECIAL": 5
            }
          },
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "NORTH",
            "empty": {
              "DRY": 7,
              "REEFER": 2,
              "SPECIAL": 7
            }
          },
          {
            "port": {
              "DRY": 18,
              "REEFER": 4,
              "SPECIAL": 18
            },
            "zone": "TD",
            "empty": {
              "DRY": 40,
              "REEFER": 14,
              "SPECIAL": 40
            }
          },
          {
            "port": {
              "DRY": 18,
              "REEFER": 10,
              "SPECIAL": 18
            },
            "zone": "CF",
            "empty": {
              "DRY": 40,
              "REEFER": 20,
              "SPECIAL": 40
            }
          }
        ],
        "prices": {
          "DRY": {
            "20": {
              "then": 12962,
              "empty": 7400,
              "first": 7092
            },
            "40": {
              "then": 25445,
              "empty": 15000,
              "first": 13465
            },
            "45": {
              "then": 25445,
              "empty": 15000,
              "first": 14185
            }
          },
          "REEFER": {
            "20": {
              "then": 37500,
              "empty": 37500,
              "first": 37500
            },
            "40": {
              "then": 75000,
              "empty": 75000,
              "first": 75000
            },
            "45": {
              "then": 75000,
              "empty": 75000,
              "first": 75000
            }
          },
          "SPECIAL": {
            "20": {
              "then": 12962,
              "empty": 7400,
              "first": 7092
            },
            "40": {
              "then": 25445,
              "empty": 15000,
              "first": 13465
            },
            "45": {
              "then": 25445,
              "empty": 15000,
              "first": 14185
            }
          }
        },
        "currency": "XAF",
        "first_days": 10
      }
    },
    {
      "rate_provider_id": "faf89dca-b6f1-49df-807e-a6543b6a14aa",
      "name": "CMA CGM",
      "country": "CM",
      "status": "OWN",
      "own": true,
      "is_estimate": false,
      "effective_from": "2024-10-14",
      "source_name": "CMA CGM, Demurrage and Detention Cameroon, 14/10/2024",
      "source_url": "https://www.cma-cgm.com/assets/public/documents/DD_Tarifs_CAMEROON_2024-10-14.pdf",
      "borrowed_from": null,
      "saved_at": "2026-12-26T11:45:14.628Z",
      "saved_by": null,
      "body": {
        "free": [
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "CITY",
            "empty": {
              "DRY": 2,
              "REEFER": 2,
              "SPECIAL": 2
            }
          },
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "CENTRE",
            "empty": {
              "DRY": 2,
              "REEFER": 2,
              "SPECIAL": 2
            }
          },
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "EAST_WEST",
            "empty": {
              "DRY": 2,
              "REEFER": 2,
              "SPECIAL": 2
            }
          },
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "NORTH",
            "empty": {
              "DRY": 7,
              "REEFER": 7,
              "SPECIAL": 7
            }
          },
          {
            "port": {
              "DRY": 21,
              "REEFER": 15,
              "SPECIAL": 15
            },
            "zone": "TD",
            "empty": {
              "DRY": 30,
              "REEFER": 15,
              "SPECIAL": 15
            },
            "first_days": 0
          },
          {
            "port": {
              "DRY": 21,
              "REEFER": 15,
              "SPECIAL": 15
            },
            "zone": "CF",
            "empty": {
              "DRY": 30,
              "REEFER": 15,
              "SPECIAL": 15
            },
            "first_days": 0
          }
        ],
        "prices": {
          "DRY": {
            "20": {
              "then": 12962,
              "empty": 7400,
              "first": 7092
            },
            "40": {
              "then": 25444,
              "empty": 15000,
              "first": 13465
            },
            "45": {
              "then": 25444,
              "empty": 15000,
              "first": 13465
            }
          },
          "REEFER": {
            "20": {
              "then": 37500,
              "empty": 37500,
              "first": 37500
            },
            "40": {
              "then": 75000,
              "empty": 75000,
              "first": 75000
            },
            "45": {
              "then": 75000,
              "empty": 75000,
              "first": 75000
            }
          },
          "SPECIAL": {
            "20": {
              "then": 12962,
              "empty": 7400,
              "first": 7092
            },
            "40": {
              "then": 25444,
              "empty": 15000,
              "first": 13465
            },
            "45": {
              "then": 25444,
              "empty": 15000,
              "first": 13465
            }
          }
        },
        "currency": "XAF",
        "first_days": 10
      }
    },
    {
      "rate_provider_id": "b1a61e50-dc01-45ce-9016-55f41e1ddc5e",
      "name": "MSC (Mediterranean Shipping Company)",
      "country": "CM",
      "status": "ESTIMATE",
      "own": false,
      "is_estimate": true,
      "effective_from": "2024-01-25",
      "source_name": "Maersk, Cameroon import, 25/01/2024",
      "source_url": "https://www.maersk.com/local-information/imea/cameroon/import",
      "borrowed_from": "Maersk",
      "saved_at": null,
      "saved_by": null,
      "body": {
        "free": [
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "CITY",
            "empty": {
              "DRY": 2,
              "REEFER": 2,
              "SPECIAL": 2
            }
          },
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "CENTRE",
            "empty": {
              "DRY": 4,
              "REEFER": 2,
              "SPECIAL": 4
            }
          },
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "EAST_WEST",
            "empty": {
              "DRY": 5,
              "REEFER": 2,
              "SPECIAL": 5
            }
          },
          {
            "port": {
              "DRY": 11,
              "REEFER": 2,
              "SPECIAL": 11
            },
            "zone": "NORTH",
            "empty": {
              "DRY": 7,
              "REEFER": 2,
              "SPECIAL": 7
            }
          },
          {
            "port": {
              "DRY": 18,
              "REEFER": 4,
              "SPECIAL": 18
            },
            "zone": "TD",
            "empty": {
              "DRY": 40,
              "REEFER": 14,
              "SPECIAL": 40
            }
          },
          {
            "port": {
              "DRY": 18,
              "REEFER": 10,
              "SPECIAL": 18
            },
            "zone": "CF",
            "empty": {
              "DRY": 40,
              "REEFER": 20,
              "SPECIAL": 40
            }
          }
        ],
        "prices": {
          "DRY": {
            "20": {
              "then": 12962,
              "empty": 7400,
              "first": 7092
            },
            "40": {
              "then": 25445,
              "empty": 15000,
              "first": 13465
            },
            "45": {
              "then": 25445,
              "empty": 15000,
              "first": 14185
            }
          },
          "REEFER": {
            "20": {
              "then": 37500,
              "empty": 37500,
              "first": 37500
            },
            "40": {
              "then": 75000,
              "empty": 75000,
              "first": 75000
            },
            "45": {
              "then": 75000,
              "empty": 75000,
              "first": 75000
            }
          },
          "SPECIAL": {
            "20": {
              "then": 12962,
              "empty": 7400,
              "first": 7092
            },
            "40": {
              "then": 25445,
              "empty": 15000,
              "first": 13465
            },
            "45": {
              "then": 25445,
              "empty": 15000,
              "first": 14185
            }
          }
        },
        "currency": "XAF",
        "first_days": 10
      }
    }
  ],
  "ports": [
    {
      "port_place_id": "645722ff-a7a0-4831-9f02-de8b1869b8d3",
      "name": "Douala",
      "country": "CM",
      "status": "OWN",
      "own": true,
      "is_estimate": false,
      "effective_from": "2022-02-22",
      "source_name": "RTC Douala operating rules, Annex IV, and price list of 22/02/2022",
      "source_url": "https://rtcdouala.cm/wp-content/uploads/2023/09/REX-RTC.pdf",
      "borrowed_from": null,
      "saved_at": "2026-12-26T11:45:14.628Z",
      "saved_by": null,
      "body": {
        "yard": {
          "amount": {
            "20": 100000,
            "40": 200000
          },
          "after_days": 15
        },
        "storage": {
          "bands": [
            {
              "to": 20,
              "local": {
                "20": 600,
                "40": 1200
              },
              "transit": {
                "20": 150,
                "40": 300
              }
            },
            {
              "to": 40,
              "local": {
                "20": 2400,
                "40": 4800
              },
              "transit": {
                "20": 600,
                "40": 1200
              }
            },
            {
              "to": 70,
              "local": {
                "20": 7200,
                "40": 14400
              },
              "transit": {
                "20": 1800,
                "40": 3600
              }
            },
            {
              "to": null,
              "local": {
                "20": 12000,
                "40": 24000
              },
              "transit": {
                "20": 3000,
                "40": 6000
              }
            }
          ],
          "shares": [
            {
              "name": "PAD",
              "percent": 50
            },
            {
              "name": "RTC",
              "percent": 50
            }
          ],
          "free_days": 11,
          "working_days": true,
          "transit_zones": [
            "NORTH",
            "TD",
            "CF"
          ]
        },
        "currency": "XAF",
        "plugging": {
          "per_day": {
            "20": 13000,
            "40": 13000
          }
        }
      }
    },
    {
      "port_place_id": "4e889407-abb2-4bcf-aa78-1c98a26d4f4f",
      "name": "Kribi",
      "country": "CM",
      "status": "ESTIMATE",
      "own": true,
      "is_estimate": true,
      "effective_from": "2022-07-01",
      "source_name": "KCT Kribi price list, published 08/02/2024. Yard Occupancy is Douala's.",
      "source_url": "https://logistiquemagazine.com/les-cles-de-la-transparence-comprendre-chaque-ligne-de-votre-facture-de-dedouanement-a-limportation-au-cameroun-partie-4-formalites-denlevement/",
      "borrowed_from": null,
      "saved_at": "2026-12-26T11:45:14.628Z",
      "saved_by": null,
      "body": {
        "yard": {
          "amount": {
            "20": 100000,
            "40": 200000
          },
          "after_days": 15
        },
        "storage": {
          "bands": [
            {
              "to": 30,
              "local": {
                "20": 1701,
                "40": 3402
              },
              "transit": {
                "20": 424,
                "40": 854
              }
            },
            {
              "to": 40,
              "local": {
                "20": 3402,
                "40": 6811
              },
              "transit": {
                "20": 854,
                "40": 1701
              }
            },
            {
              "to": 50,
              "local": {
                "20": 6811,
                "40": 13615
              },
              "transit": {
                "20": 1701,
                "40": 3402
              }
            },
            {
              "to": null,
              "local": {
                "20": 13615,
                "40": 27230
              },
              "transit": {
                "20": 3402,
                "40": 6811
              }
            }
          ],
          "shares": [
            {
              "name": "KCT",
              "percent": 100
            }
          ],
          "free_days": 11,
          "working_days": true,
          "transit_zones": [
            "TD",
            "CF"
          ]
        },
        "currency": "XAF",
        "plugging": {
          "per_day": {
            "20": 9000,
            "40": 9000
          }
        }
      }
    }
  ]
};

export const asked: Question = {
  "dossier_id": null,
  "rate_provider_id": "e2ea9af0-b1b3-4905-9f60-76b74519b657",
  "port_place_id": "4e889407-abb2-4bcf-aa78-1c98a26d4f4f",
  "zone": "CITY",
  "arrived_on": "2026-12-01",
  "containers": [
    {
      "container_type_ref_id": "f5b435f0-c03d-42f0-98b9-a6fff8ac9182",
      "qty": 2
    }
  ],
  "free_port_days": null,
  "free_empty_days": null,
  "leave_on": "2026-12-31",
  "return_days": null,
  "discount_percent": null
};

export const estimate = {
  "currency": "XAF",
  "zone": "CITY",
  "leave_on": "2026-12-31",
  "charges": [
    {
      "code": "DEMURRAGE",
      "amount": 778200,
      "days": 20,
      "starts_on": "2026-12-12",
      "is_estimate": false
    },
    {
      "code": "STORAGE",
      "amount": 95256,
      "days": 14,
      "starts_on": "2026-12-15",
      "shares": [
        {
          "name": "KCT",
          "amount": 95256
        }
      ],
      "is_estimate": true
    },
    {
      "code": "YARD",
      "amount": 400000,
      "days": null,
      "starts_on": "2026-12-17",
      "is_estimate": true
    },
    {
      "code": "PLUGGING",
      "amount": 0,
      "days": 0,
      "starts_on": null,
      "is_estimate": true
    },
    {
      "code": "DETENTION",
      "amount": 0,
      "days": 0,
      "starts_on": null,
      "is_estimate": false
    }
  ],
  "boxes": [
    {
      "key": "0",
      "label": null,
      "type_label": {
        "en": "40' HC",
        "fr": "40' HC"
      },
      "kind": "DRY",
      "size": "40",
      "qty": 2,
      "arrived_on": "2026-12-01",
      "left_on": null,
      "returned_on": null,
      "until": "2026-12-31",
      "free_until": "2026-12-11",
      "free_days": {
        "port": 11,
        "empty": 2
      },
      "standard_free_days": {
        "port": 11,
        "empty": 2
      },
      "charges": {
        "DEMURRAGE": {
          "amount": 778200,
          "days": 20,
          "starts_on": "2026-12-12",
          "steps": [
            {
              "days": 10,
              "price": 13465,
              "amount": 269300
            },
            {
              "days": 10,
              "price": 25445,
              "amount": 508900
            }
          ]
        },
        "STORAGE": {
          "amount": 95256,
          "days": 14,
          "starts_on": "2026-12-15",
          "steps": [
            {
              "days": 14,
              "price": 3402,
              "amount": 95256
            }
          ]
        },
        "YARD": {
          "amount": 400000,
          "days": null,
          "starts_on": "2026-12-17",
          "steps": [
            {
              "days": null,
              "price": 200000,
              "amount": 400000
            }
          ]
        },
        "PLUGGING": {
          "amount": 0,
          "days": 0,
          "starts_on": null,
          "steps": []
        },
        "DETENTION": {
          "amount": 0,
          "days": 0,
          "starts_on": null,
          "steps": []
        }
      },
      "per_day": 57694,
      "total": 1273456
    }
  ],
  "total": 1273456,
  "vat_rate": 0.1925,
  "vat": 245140,
  "total_with_vat": 1518596,
  "free_until": "2026-12-11",
  "per_day": 57694,
  "boxes_in_port": 2,
  "box_count": 2,
  "discount": null,
  "is_estimate": true,
  "estimate": [
    "PORT_RATES"
  ],
  "today": {
    "on": "2026-12-26",
    "total": 991790,
    "vat": 190920,
    "total_with_vat": 1182710,
    "per_day": 57694
  },
  "line": {
    "rate_provider_id": "e2ea9af0-b1b3-4905-9f60-76b74519b657",
    "name": "Maersk",
    "own": true,
    "is_estimate": false,
    "effective_from": "2024-01-25",
    "source_name": "Maersk, Cameroon import, 25/01/2024",
    "source_url": "https://www.maersk.com/local-information/imea/cameroon/import"
  },
  "port": {
    "port_place_id": "4e889407-abb2-4bcf-aa78-1c98a26d4f4f",
    "name": "Kribi",
    "country": "CM",
    "own": true,
    "is_estimate": true,
    "effective_from": "2022-07-01",
    "source_name": "KCT Kribi price list, published 08/02/2024. Yard Occupancy is Douala's.",
    "source_url": "https://logistiquemagazine.com/les-cles-de-la-transparence-comprendre-chaque-ligne-de-votre-facture-de-dedouanement-a-limportation-au-cameroun-partie-4-formalites-denlevement/"
  },
  "zones": [
    {
      "zone_code": "CITY",
      "name": "Douala or Kribi",
      "name_fr": "Douala ou Kribi"
    },
    {
      "zone_code": "CENTRE",
      "name": "Centre and South",
      "name_fr": "Centre et Sud"
    },
    {
      "zone_code": "EAST_WEST",
      "name": "East and West",
      "name_fr": "Est et Ouest"
    },
    {
      "zone_code": "NORTH",
      "name": "North",
      "name_fr": "Nord"
    },
    {
      "zone_code": "TD",
      "name": "Chad (transit)",
      "name_fr": "Tchad (transit)"
    },
    {
      "zone_code": "CF",
      "name": "Central African Republic (transit)",
      "name_fr": "République centrafricaine (transit)"
    }
  ],
  "free_time": {
    "agreed_port": null,
    "agreed_empty": null,
    "standard": [
      {
        "kind": "DRY",
        "port": 11,
        "empty": 2
      }
    ]
  }
} satisfies Estimate as Estimate;
