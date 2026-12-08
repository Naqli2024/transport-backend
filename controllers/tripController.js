const Trip = require("../models/Trip");
const TripDocument = require("../models/TripDocument");
const Vehicle = require("../models/Vehicle");
const VendorVehicle = require("../models/VendorVehicle");
const Driver = require("../models/Driver");
const Customer = require("../models/Customer");
const Broker = require("../models/Broker");
const PreTripInspection = require("../models/PreTripInspection");
const PostTripInspection = require("../models/PostTripInspection");
const Fuel = require("../models/Fuel");
const TripExpense = require("../models/TripExpense");
const {
  uploadFile,
  getSignedUrl,
  deleteFile,
  replaceFile,
} = require("../utils/gcpUpload");
const FuelEntry = require("../models/FuelEntry");

/* ===============================
   CREATE TRIP
================================ */

exports.createTrip = async (req, res) => {
  try {
    const businessId = req.user.businessId;

    const {
      fleetSource,
      vehicleId,
      vehicleCategory,
      vendorId,
      vendorVehicleId,
      vendorAmount,
      journeyType,
      journeyLegs,
      tripCreatingDate,
    } = req.body;

    // =========================================================
    // BASIC VALIDATION
    // =========================================================

    if (!fleetSource) {
      return res.status(400).json({
        success: false,
        message: "fleetSource is required",
      });
    }

    if (!journeyType) {
      return res.status(400).json({
        success: false,
        message: "journeyType is required",
      });
    }

    if (!Array.isArray(journeyLegs) || journeyLegs.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one journey leg is required",
      });
    }

    // =========================================================
    // TRIP CREATING DATE VALIDATION
    // =========================================================

    if (tripCreatingDate) {
      const parsedDate = new Date(tripCreatingDate);

      if (isNaN(parsedDate.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Invalid tripCreatingDate",
        });
      }
    }

    // =========================================================
    // JOURNEY TYPE LEG COUNT VALIDATION
    // =========================================================

    switch (journeyType) {
      case "One Way":
        if (journeyLegs.length !== 1) {
          return res.status(400).json({
            success: false,
            message: "One Way journey must contain exactly 1 leg",
          });
        }
        break;

      case "Round Trip":
        if (journeyLegs.length !== 2) {
          return res.status(400).json({
            success: false,
            message: "Round Trip journey must contain exactly 2 legs",
          });
        }
        break;

      case "Multi Leg":
        if (journeyLegs.length < 1) {
          return res.status(400).json({
            success: false,
            message: "Multi Leg journey must contain at least 1 leg",
          });
        }
        break;

      case "Relay":
        if (journeyLegs.length !== 2) {
          return res.status(400).json({
            success: false,
            message: "Relay journey must contain exactly 2 legs",
          });
        }
        break;

      case "Dedicated":
        if (journeyLegs.length < 1) {
          return res.status(400).json({
            success: false,
            message: "Dedicated journey must contain at least 1 leg",
          });
        }
        break;

      default:
        return res.status(400).json({
          success: false,
          message: `Invalid journey type: ${journeyType}`,
        });
    }

    // =========================================================
    // VEHICLE VALIDATION
    // =========================================================

    if (fleetSource === "Own Fleet") {
      if (!vehicleId) {
        return res.status(400).json({
          success: false,
          message: "vehicleId is required for Own Fleet",
        });
      }

      const vehicle = await Vehicle.findOne({
        _id: vehicleId,
        businessId,
        fleet: "vehicle",
        status: "Available",
      });

      if (!vehicle) {
        return res.status(400).json({
          success: false,
          message: "Vehicle not found or not available",
        });
      }
    }

    if (fleetSource === "Vendor") {
      if (!vendorId) {
        return res.status(400).json({
          success: false,
          message: "vendorId is required for Vendor fleet",
        });
      }

      if (!vendorVehicleId) {
        return res.status(400).json({
          success: false,
          message: "vendorVehicleId is required for Vendor fleet",
        });
      }

      if (
        vendorAmount === undefined ||
        vendorAmount === null ||
        vendorAmount === ""
      ) {
        return res.status(400).json({
          success: false,
          message: "vendorAmount is required for Vendor fleet",
        });
      }

      if (isNaN(vendorAmount) || Number(vendorAmount) < 0) {
        return res.status(400).json({
          success: false,
          message: "vendorAmount must be a valid non-negative number",
        });
      }

      const vendorVehicle = await VendorVehicle.findOne({
        _id: vendorVehicleId,
        vendorId,
        businessId,
        status: "Available",
      });

      if (!vendorVehicle) {
        return res.status(400).json({
          success: false,
          message: "Vendor vehicle not found or not available",
        });
      }
    }

    // =========================================================
    // VALIDATE EACH LEG
    // =========================================================

    const processedLegs = [];

    const usedDrivers = new Set();

    for (let i = 0; i < journeyLegs.length; i++) {
      const leg = journeyLegs[i];

      // -------------------------------------------------------
      // ROUTE
      // -------------------------------------------------------

      if (!leg.from || !leg.to) {
        return res.status(400).json({
          success: false,
          message: `From and To are required for Leg ${i + 1}`,
        });
      }

      // -------------------------------------------------------
      // CUSTOMER / BROKER
      // -------------------------------------------------------

      if (!leg.customerId && !leg.brokerId) {
        return res.status(400).json({
          success: false,
          message: `Either customerId or brokerId is required for Leg ${i + 1}`,
        });
      }

      // -------------------------------------------------------
      // CUSTOMER VALIDATION
      // -------------------------------------------------------

      if (leg.customerId) {
        const customer = await Customer.findOne({
          _id: leg.customerId,
          businessId,
          status: "Active",
        });

        if (!customer) {
          return res.status(400).json({
            success: false,
            message: `Customer not found or inactive for Leg ${i + 1}`,
          });
        }
      }

      // -------------------------------------------------------
      // BROKER VALIDATION
      // -------------------------------------------------------

      if (leg.brokerId) {
        const broker = await Broker.findOne({
          _id: leg.brokerId,
          businessId,
          status: "Active",
        });

        if (!broker) {
          return res.status(400).json({
            success: false,
            message: `Broker not found or inactive for Leg ${i + 1}`,
          });
        }

        // brokerAmount is mandatory when brokerId is provided
        if (
          leg.brokerAmount === undefined ||
          leg.brokerAmount === null ||
          leg.brokerAmount === ""
        ) {
          return res.status(400).json({
            success: false,
            message: `brokerAmount is required when brokerId is provided for Leg ${i + 1}`,
          });
        }

        if (isNaN(leg.brokerAmount) || Number(leg.brokerAmount) < 0) {
          return res.status(400).json({
            success: false,
            message: `brokerAmount must be a valid non-negative number for Leg ${i + 1}`,
          });
        }

        leg.brokerAmount = Number(leg.brokerAmount);
      } else {
        // Customer trip should not carry broker amount
        leg.brokerAmount = 0;
      }

      // -------------------------------------------------------
      // DRIVER 1 VALIDATION
      // -------------------------------------------------------

      if (!leg.driver1) {
        return res.status(400).json({
          success: false,
          message: `driver1 is required for Leg ${i + 1}`,
        });
      }

      const driver1 = await Driver.findOne({
        _id: leg.driver1,
        businessId,
        availableStatus: "Available",
      });

      if (!driver1) {
        return res.status(400).json({
          success: false,
          message: `Driver 1 not found or unavailable for Leg ${i + 1}`,
        });
      }

      // Prevent same driver being assigned to multiple legs
      if (usedDrivers.has(String(leg.driver1))) {
        return res.status(400).json({
          success: false,
          message: `Driver 1 is already assigned to another leg`,
        });
      }

      usedDrivers.add(String(leg.driver1));

      // -------------------------------------------------------
      // DRIVER 2 VALIDATION
      // -------------------------------------------------------

      if (leg.driver2) {
        if (String(leg.driver1) === String(leg.driver2)) {
          return res.status(400).json({
            success: false,
            message: `Driver 1 and Driver 2 cannot be the same for Leg ${i + 1}`,
          });
        }

        const driver2 = await Driver.findOne({
          _id: leg.driver2,
          businessId,
          availableStatus: "Available",
        });

        if (!driver2) {
          return res.status(400).json({
            success: false,
            message: `Driver 2 not found or unavailable for Leg ${i + 1}`,
          });
        }

        if (usedDrivers.has(String(leg.driver2))) {
          return res.status(400).json({
            success: false,
            message: `Driver 2 is already assigned to another leg`,
          });
        }

        usedDrivers.add(String(leg.driver2));
      }

      // -------------------------------------------------------
      // DRIVER SALARY
      // -------------------------------------------------------

      if (
        leg.driverSalary !== undefined &&
        (typeof leg.driverSalary !== "number" || leg.driverSalary < 0)
      ) {
        return res.status(400).json({
          success: false,
          message: `Invalid driverSalary for Leg ${i + 1}`,
        });
      }

      // -------------------------------------------------------
      // DRIVER ADVANCE
      // -------------------------------------------------------

      if (leg.driverAdvance !== undefined) {
        if (!Array.isArray(leg.driverAdvance)) {
          return res.status(400).json({
            success: false,
            message: `driverAdvance must be an array for Leg ${i + 1}`,
          });
        }

        for (const advance of leg.driverAdvance) {
          if (!advance.date || advance.amount === undefined) {
            return res.status(400).json({
              success: false,
              message: `Each driverAdvance entry must contain date and amount for Leg ${i + 1}`,
            });
          }

          if (typeof advance.amount !== "number" || advance.amount < 0) {
            return res.status(400).json({
              success: false,
              message: `Invalid driverAdvance amount for Leg ${i + 1}`,
            });
          }
        }
      }

      // =======================================================
      // BUILD LEG
      // Backend controls legNo and legStatus
      // =======================================================

      processedLegs.push({
        ...leg,

        legNo: i + 1,

        legStatus: "Pre Trip Pending",
      });
    }

    // =========================================================
    // CREATE TRIP
    // =========================================================

    const trip = await Trip.create({
      businessId,

      fleetSource,

      vehicleId: fleetSource === "Own Fleet" ? vehicleId : undefined,

      vehicleCategory,

      vendorId: fleetSource === "Vendor" ? vendorId : undefined,

      vendorVehicleId: fleetSource === "Vendor" ? vendorVehicleId : undefined,

      vendorAmount: fleetSource === "Vendor" ? Number(vendorAmount) : 0,

      journeyType,

      tripCreatingDate: tripCreatingDate
        ? new Date(tripCreatingDate)
        : undefined,

      currentLeg: 1,

      tripStatus: "Pre Trip Pending",

      journeyLegs: processedLegs,

      totalFuelCost: 0,
      totalFuelQuantity: 0,
      totalExpense: 0,
      profit: 0,
      distanceTravelled: 0,
    });

    // =========================================================
    // RESERVE VEHICLE
    // =========================================================

    if (fleetSource === "Own Fleet") {
      await Vehicle.findOneAndUpdate(
        {
          _id: vehicleId,
          businessId,
        },
        {
          $set: {
            status: "Reserved",
            currentTripId: trip._id,
          },
        },
      );
    }

    // =========================================================
    // RESERVE VENDOR VEHICLE
    // =========================================================

    if (fleetSource === "Vendor") {
      await VendorVehicle.findOneAndUpdate(
        {
          _id: vendorVehicleId,
          vendorId,
          businessId,
        },
        {
          $set: {
            status: "On Trip",
            currentTripId: trip._id,
          },
        },
      );
    }

    // =========================================================
    // RESERVE ALL DRIVERS
    // =========================================================

    for (const leg of processedLegs) {
      await Driver.findOneAndUpdate(
        {
          _id: leg.driver1,
          businessId,
        },
        {
          $set: {
            availableStatus: "Reserved",
            currentTripId: trip._id,
          },
        },
      );

      if (leg.driver2) {
        await Driver.findOneAndUpdate(
          {
            _id: leg.driver2,
            businessId,
          },
          {
            $set: {
              availableStatus: "Reserved",
              currentTripId: trip._id,
            },
          },
        );
      }
    }

    // =========================================================
    // RESPONSE
    // =========================================================

    return res.status(201).json({
      success: true,
      message: "Trip created successfully",
      data: trip,
    });
  } catch (error) {
    console.error("createTrip error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* ===============================
   GET ALL TRIPS
================================ */

exports.getTrips = async (req, res) => {
  try {
    const trips = await Trip.find({
      businessId: req.user.businessId,
    })
      .populate("vehicleId")
      .populate("vendorId")
      .populate("vendorVehicleId")
      .populate("journeyLegs.driver1")
      .populate("journeyLegs.driver2")
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      count: trips.length,
      data: trips,
    });
  } catch (error) {
    console.error("getTrips error:", error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* ===============================
   GET SINGLE TRIP
================================ */

exports.getTrip = async (req, res) => {
  try {
    const trip = await Trip.findOne({
      _id: req.params.id,
      businessId: req.user.businessId,
    })
      .populate("vehicleId")
      .populate("vendorId")
      .populate("vendorVehicleId")
      .populate("journeyLegs.driver1")
      .populate("journeyLegs.driver2")
      .populate("journeyLegs.customerId")
      .populate("journeyLegs.brokerId");

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: trip,
    });
  } catch (error) {
    console.error("getTrip error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* ===============================
   UPDATE TRIP
================================ */

exports.updateTrip = async (req, res) => {
  try {
    const { id } = req.params;
    const { businessId } = req.user;

    const trip = await Trip.findOne({
      _id: id,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // ---------------------------------------------------------
    // 1. Closed trips cannot be updated
    // ---------------------------------------------------------
    if (trip.tripStatus === "Closed") {
      return res.status(400).json({
        success: false,
        message: "Closed trips cannot be updated",
      });
    }

    // ---------------------------------------------------------
    // 2. Validate request when adding journey legs
    // ---------------------------------------------------------
    if (req.body.journeyLegs !== undefined) {
      if (
        !Array.isArray(req.body.journeyLegs) ||
        req.body.journeyLegs.length === 0
      ) {
        return res.status(400).json({
          success: false,
          message: "journeyLegs must be a non-empty array",
        });
      }

      if (trip.journeyType !== "Multi Leg") {
        return res.status(400).json({
          success: false,
          message: "Journey legs can only be added to Multi Leg trips",
        });
      }

      if (trip.tripStatus !== "Completed") {
        return res.status(400).json({
          success: false,
          message:
            "New journey legs can only be added after the current trip is completed",
        });
      }

      const allExistingLegsCompleted = trip.journeyLegs.every(
        (leg) => leg.legStatus === "Completed",
      );

      if (!allExistingLegsCompleted) {
        return res.status(400).json({
          success: false,
          message:
            "All existing journey legs must be completed before adding new legs",
        });
      }
    }

    // ---------------------------------------------------------
    // 3. Remove protected request fields
    // The existing vehicle assignment remains unchanged.
    // Drivers must be provided inside journeyLegs[].
    // ---------------------------------------------------------
    delete req.body.vehicleId;
    delete req.body.vendorId;
    delete req.body.vendorVehicleId;
    delete req.body.driver1;
    delete req.body.driver2;
    delete req.body.fleetSource;

    delete req.body.tripStatus;
    delete req.body.currentLeg;
    delete req.body.totalFuelCost;
    delete req.body.totalFuelQuantity;
    delete req.body.totalFuelEntries;
    delete req.body.totalExpense;
    delete req.body.totalExpenseEntries;
    delete req.body.profit;
    delete req.body.distanceTravelled;
    delete req.body.completedAt;
    delete req.body.closedAt;
    delete req.body.settlement;

    // ---------------------------------------------------------
    // 4. Update brokerAmount for an existing leg
    // ---------------------------------------------------------
    if (req.body.legNo !== undefined && req.body.brokerAmount !== undefined) {
      const legNo = Number(req.body.legNo);

      if (!Number.isInteger(legNo) || legNo <= 0) {
        return res.status(400).json({
          success: false,
          message: "Valid legNo is required",
        });
      }

      const leg = trip.journeyLegs.find((item) => Number(item.legNo) === legNo);

      if (!leg) {
        return res.status(404).json({
          success: false,
          message: `Journey leg ${legNo} not found`,
        });
      }

      if (!leg.brokerId) {
        return res.status(400).json({
          success: false,
          message: `brokerAmount can only be updated when brokerId exists for Leg ${legNo}`,
        });
      }

      const brokerAmount = Number(req.body.brokerAmount);

      if (
        req.body.brokerAmount === null ||
        req.body.brokerAmount === "" ||
        !Number.isFinite(brokerAmount) ||
        brokerAmount < 0
      ) {
        return res.status(400).json({
          success: false,
          message:
            "brokerAmount must be a valid number greater than or equal to 0",
        });
      }

      leg.brokerAmount = brokerAmount;

      await trip.save();

      return res.status(200).json({
        success: true,
        message: `Broker amount updated successfully for Leg ${legNo}`,
        data: {
          tripId: trip._id,
          tripNo: trip.tripNo,
          legNo: leg.legNo,
          brokerId: leg.brokerId,
          brokerAmount: leg.brokerAmount,
        },
      });
    }

    // ---------------------------------------------------------
    // 5. Add driver advance to an existing leg
    // ---------------------------------------------------------
    if (req.body.legNo !== undefined && req.body.driverAdvance !== undefined) {
      const legNo = Number(req.body.legNo);

      if (!Number.isInteger(legNo) || legNo <= 0) {
        return res.status(400).json({
          success: false,
          message: "Valid legNo is required",
        });
      }

      const leg = trip.journeyLegs.find((item) => Number(item.legNo) === legNo);

      if (!leg) {
        return res.status(404).json({
          success: false,
          message: `Journey leg ${legNo} not found`,
        });
      }

      const advance = req.body.driverAdvance;

      if (
        !advance ||
        advance.amount === undefined ||
        advance.amount === null ||
        advance.amount === "" ||
        !Number.isFinite(Number(advance.amount)) ||
        Number(advance.amount) < 0
      ) {
        return res.status(400).json({
          success: false,
          message: "Valid driver advance amount is required",
        });
      }

      const advanceAmount = Number(advance.amount);
      const advanceDate = advance.date ? new Date(advance.date) : new Date();

      if (isNaN(advanceDate.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Invalid driver advance date",
        });
      }

      if (!leg.driverAdvance) {
        leg.driverAdvance = [];
      }

      leg.driverAdvance.push({
        amount: advanceAmount,
        date: advanceDate,
      });

      await trip.save();

      return res.status(200).json({
        success: true,
        message: `Driver advance updated successfully for Leg ${legNo}`,
        data: {
          tripId: trip._id,
          tripNo: trip.tripNo,
          legNo: leg.legNo,
          driverAdvance: leg.driverAdvance,
        },
      });
    }

    // ---------------------------------------------------------
    // 6. Add new journey legs
    // ---------------------------------------------------------
    if (req.body.journeyLegs !== undefined) {
      const existingLegCount = trip.journeyLegs.length;
      const newLegs = [];

      // Validate all new legs before reserving any resources.
      for (let i = 0; i < req.body.journeyLegs.length; i++) {
        const leg = req.body.journeyLegs[i];
        const newLegNo = existingLegCount + i + 1;

        if (!leg || typeof leg !== "object" || Array.isArray(leg)) {
          return res.status(400).json({
            success: false,
            message: `Invalid journey leg data for Leg ${newLegNo}`,
          });
        }

        // From / To
        if (!leg.from || !leg.to) {
          return res.status(400).json({
            success: false,
            message: `From and To are required for Leg ${newLegNo}`,
          });
        }

        // Customer / Broker
        if (!leg.customerId && !leg.brokerId) {
          return res.status(400).json({
            success: false,
            message: `Either customerId or brokerId is required for Leg ${newLegNo}`,
          });
        }

        // Customer validation
        if (leg.customerId) {
          const customer = await Customer.findOne({
            _id: leg.customerId,
            businessId,
          });

          if (!customer) {
            return res.status(400).json({
              success: false,
              message: `Customer not found for Leg ${newLegNo}`,
            });
          }
        }

        // Broker validation
        if (leg.brokerId) {
          const broker = await Broker.findOne({
            _id: leg.brokerId,
            businessId,
            status: "Active",
          });

          if (!broker) {
            return res.status(400).json({
              success: false,
              message: `Active broker not found for Leg ${newLegNo}`,
            });
          }
        }

        // brokerAmount validation
        let brokerAmount = 0;

        if (leg.brokerAmount !== undefined) {
          if (!leg.brokerId) {
            return res.status(400).json({
              success: false,
              message: `brokerAmount can only be provided when brokerId exists for Leg ${newLegNo}`,
            });
          }

          brokerAmount = Number(leg.brokerAmount);

          if (
            leg.brokerAmount === null ||
            leg.brokerAmount === "" ||
            !Number.isFinite(brokerAmount) ||
            brokerAmount < 0
          ) {
            return res.status(400).json({
              success: false,
              message: `Invalid brokerAmount for Leg ${newLegNo}`,
            });
          }
        }

        // Driver 1 validation
        if (leg.driver1) {
          const driver1 = await Driver.findOne({
            _id: leg.driver1,
            businessId,
          });

          if (!driver1) {
            return res.status(400).json({
              success: false,
              message: `Driver 1 not found for Leg ${newLegNo}`,
            });
          }

          if (driver1.availableStatus !== "Available") {
            return res.status(400).json({
              success: false,
              message: `Driver 1 is not available for Leg ${newLegNo}. Current status: ${driver1.availableStatus}`,
            });
          }
        }

        // Driver 2 validation
        if (leg.driver2) {
          if (
            leg.driver1 &&
            leg.driver1.toString() === leg.driver2.toString()
          ) {
            return res.status(400).json({
              success: false,
              message: `Driver 1 and Driver 2 cannot be the same for Leg ${newLegNo}`,
            });
          }

          const driver2 = await Driver.findOne({
            _id: leg.driver2,
            businessId,
          });

          if (!driver2) {
            return res.status(400).json({
              success: false,
              message: `Driver 2 not found for Leg ${newLegNo}`,
            });
          }

          if (driver2.availableStatus !== "Available") {
            return res.status(400).json({
              success: false,
              message: `Driver 2 is not available for Leg ${newLegNo}. Current status: ${driver2.availableStatus}`,
            });
          }
        }

        // Driver salary validation
        let driverSalary = leg.driverSalary;

        if (driverSalary !== undefined && driverSalary !== null) {
          driverSalary = Number(driverSalary);

          if (!Number.isFinite(driverSalary) || driverSalary < 0) {
            return res.status(400).json({
              success: false,
              message: `Invalid driverSalary for Leg ${newLegNo}`,
            });
          }
        }

        // Driver advance validation
        let driverAdvance = [];

        if (leg.driverAdvance !== undefined && leg.driverAdvance !== null) {
          if (!Array.isArray(leg.driverAdvance)) {
            return res.status(400).json({
              success: false,
              message: `driverAdvance must be an array for Leg ${newLegNo}`,
            });
          }

          for (const advance of leg.driverAdvance) {
            if (
              !advance ||
              advance.amount === undefined ||
              advance.amount === null ||
              advance.amount === "" ||
              !Number.isFinite(Number(advance.amount)) ||
              Number(advance.amount) < 0
            ) {
              return res.status(400).json({
                success: false,
                message: `Invalid driver advance amount for Leg ${newLegNo}`,
              });
            }

            if (advance.date) {
              const advanceDate = new Date(advance.date);

              if (isNaN(advanceDate.getTime())) {
                return res.status(400).json({
                  success: false,
                  message: `Invalid driver advance date for Leg ${newLegNo}`,
                });
              }
            }
          }

          driverAdvance = leg.driverAdvance.map((advance) => ({
            amount: Number(advance.amount),
            ...(advance.date ? { date: new Date(advance.date) } : {}),
          }));
        }

        // Build the new leg with backend-controlled workflow fields.
        // Client-provided operational state must not be trusted.
        const {
          _id,
          legNo,
          legStatus,
          loading,
          unloading,
          weighbridge,
          tripExpense,
          completedAt,
          pickupReachedAt,
          startTime,
          endTime,
          arrivalTime,
          arrivalOdometer,
          arrivalRemarks,
          distanceTravelled,
          ...legData
        } = leg;

        newLegs.push({
          ...legData,
          legNo: newLegNo,
          legStatus: "Pre Trip Pending",
          brokerAmount,
          ...(driverSalary !== undefined ? { driverSalary } : {}),
          driverAdvance,

          pickupReachedAt: undefined,
          loading: undefined,
          startTime: undefined,
          arrivalTime: undefined,
          arrivalOdometer: undefined,
          arrivalRemarks: undefined,
          endTime: undefined,
          unloading: undefined,
          PC: { amount: 0 },
          pod: undefined,
          weighbridge: undefined,
          tripExpense: [],
          distanceTravelled: 0,
          completedAt: undefined,
        });
      }

      // -------------------------------------------------------
      // 7. Reserve the existing vehicle and new-leg drivers
      // -------------------------------------------------------

      let vehicleBefore = null;
      let vendorVehicleBefore = null;
      const reservedDriverIds = [];

      try {
        // The same vehicle remains assigned to every journey leg.
        if (trip.fleetSource === "Own Fleet") {
          if (!trip.vehicleId) {
            return res.status(400).json({
              success: false,
              message: "No vehicle is assigned to this Own Fleet trip",
            });
          }

          vehicleBefore = await Vehicle.findOne({
            _id: trip.vehicleId,
            businessId,
          });

          if (!vehicleBefore) {
            return res.status(404).json({
              success: false,
              message: "Assigned vehicle not found",
            });
          }

          // Reserve the existing vehicle; do not change vehicleId.
          const vehicleResult = await Vehicle.updateOne(
            {
              _id: trip.vehicleId,
              businessId,
            },
            {
              $set: {
                status: "Reserved",
                currentTripId: trip._id,
              },
            },
          );

          if (vehicleResult.matchedCount === 0) {
            throw new Error("Unable to reserve the assigned vehicle");
          }
        } else if (trip.fleetSource === "Vendor") {
          if (!trip.vendorVehicleId) {
            return res.status(400).json({
              success: false,
              message: "No vendor vehicle is assigned to this trip",
            });
          }

          vendorVehicleBefore = await VendorVehicle.findOne({
            _id: trip.vendorVehicleId,
          });

          if (!vendorVehicleBefore) {
            return res.status(404).json({
              success: false,
              message: "Assigned vendor vehicle not found",
            });
          }

          // Requires "Reserved" to exist in the VendorVehicle enum.
          const vendorVehicleResult = await VendorVehicle.updateOne(
            { _id: trip.vendorVehicleId },
            {
              $set: {
                status: "Reserved",
                currentTripId: trip._id,
              },
            },
          );

          if (vendorVehicleResult.matchedCount === 0) {
            throw new Error("Unable to reserve the assigned vendor vehicle");
          }
        } else {
          throw new Error("Invalid fleet source");
        }

        // Reserve each unique driver once, even if a driver appears
        // in more than one newly appended leg.
        const driverIds = [
          ...new Set(
            newLegs
              .flatMap((leg) => [leg.driver1, leg.driver2])
              .filter(Boolean)
              .map((driverId) => driverId.toString()),
          ),
        ];

        for (const driverId of driverIds) {
          const reservedDriver = await Driver.findOneAndUpdate(
            {
              _id: driverId,
              businessId,
              availableStatus: "Available",
            },
            {
              $set: {
                availableStatus: "Reserved",
                currentTripId: trip._id,
              },
            },
            { new: true },
          );

          if (!reservedDriver) {
            throw new Error(
              `Driver ${driverId} is no longer Available. Please refresh and try again.`,
            );
          }

          reservedDriverIds.push(reservedDriver._id);
        }

        // -------------------------------------------------------
        // 8. Append legs and reopen the trip
        // -------------------------------------------------------

        trip.journeyLegs.push(...newLegs);
        trip.currentLeg = existingLegCount + 1;
        trip.tripStatus = "Pre Trip Pending";
        trip.completedAt = undefined;

        await trip.save();
      } catch (error) {
        // Roll back driver reservations if a later step fails.
        if (reservedDriverIds.length > 0) {
          await Driver.updateMany(
            {
              _id: { $in: reservedDriverIds },
              businessId,
              currentTripId: trip._id,
              availableStatus: "Reserved",
            },
            {
              $set: {
                availableStatus: "Available",
              },
              $unset: {
                currentTripId: 1,
              },
            },
          );
        }

        // Restore the vehicle's previous state.
        if (vehicleBefore) {
          const vehicleRestore = {
            $set: {
              status: vehicleBefore.status,
            },
          };

          if (vehicleBefore.currentTripId) {
            vehicleRestore.$set.currentTripId = vehicleBefore.currentTripId;
          } else {
            vehicleRestore.$unset = { currentTripId: 1 };
          }

          await Vehicle.updateOne(
            {
              _id: vehicleBefore._id,
              businessId,
              currentTripId: trip._id,
              status: "Reserved",
            },
            vehicleRestore,
          );
        }

        // Restore the vendor vehicle's previous state.
        if (vendorVehicleBefore) {
          const vendorRestore = {
            $set: {
              status: vendorVehicleBefore.status,
            },
          };

          if (vendorVehicleBefore.currentTripId) {
            vendorRestore.$set.currentTripId =
              vendorVehicleBefore.currentTripId;
          } else {
            vendorRestore.$unset = { currentTripId: 1 };
          }

          await VendorVehicle.updateOne(
            {
              _id: vendorVehicleBefore._id,
              currentTripId: trip._id,
              status: "Reserved",
            },
            vendorRestore,
          );
        }

        throw error;
      }

      // -------------------------------------------------------
      // 9. Invalidate the previous post-trip inspection
      // -------------------------------------------------------
      // Adding a leg reopens the trip, so the old final inspection
      // must not block a new inspection after the new final leg.
      try {
        await PostTripInspection.deleteOne({
          businessId,
          tripId: trip._id,
        });
      } catch (inspectionError) {
        console.error(
          "Could not invalidate old post-trip inspection:",
          inspectionError,
        );
      }

      return res.status(200).json({
        success: true,
        message:
          "Journey legs added successfully. Vehicle and drivers are reserved.",
        data: trip,
      });
    }

    // ---------------------------------------------------------
    // 10. Allowed normal trip fields
    // ---------------------------------------------------------
    const allowedTripFields = [
       "tripCreatingDate",
    ];

    for (const field of allowedTripFields) {
      if (req.body[field] !== undefined) {
        trip[field] = req.body[field];
      }
    }

    // ---------------------------------------------------------
    // 11. Save normal trip updates
    // ---------------------------------------------------------
    await trip.save();

    return res.status(200).json({
      success: true,
      message: "Trip updated successfully",
      data: trip,
    });
  } catch (error) {
    console.error("Update Trip Error:", error);

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "A duplicate record prevented this update",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Failed to update trip",
      error: error.message,
    });
  }
};

/* ===============================
   DELETE TRIP
================================ */

exports.deleteTrip = async (req, res) => {
  try {
    const trip = await Trip.findOne({
      _id: req.params.id,
      businessId: req.user.businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    if (trip.tripStatus !== "Pre Trip Pending") {
      return res.status(400).json({
        success: false,
        message: "Only Pre Trip Pending trips can be deleted",
      });
    }

    // RELEASE VEHICLE
    if (trip.fleetSource === "Own Fleet" && trip.vehicleId) {
      await Vehicle.findByIdAndUpdate(trip.vehicleId, {
        status: "Available",
      });
    }

    if (trip.fleetSource === "Vendor" && trip.vendorVehicleId) {
      await VendorVehicle.findByIdAndUpdate(trip.vendorVehicleId, {
        status: "Available",
      });
    }

    if (trip.driver1) {
      await Driver.findByIdAndUpdate(trip.driver1, {
        availableStatus: "Available",
      });
    }

    if (trip.driver2) {
      await Driver.findByIdAndUpdate(trip.driver2, {
        availableStatus: "Available",
      });
    }

    await Trip.deleteOne({
      _id: trip._id,
    });

    res.json({
      success: true,
      message: "Trip deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Reached Pickup
exports.reachedPickup = async (req, res) => {
  try {
    const businessId = req.driver.businessId;
    const { tripId } = req.params;

    // =========================================================
    // FIND TRIP
    // =========================================================

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // =========================================================
    // GET CURRENT LEG
    // =========================================================

    const currentLegIndex = trip.currentLeg - 1;

    const currentLeg = trip.journeyLegs[currentLegIndex];

    if (!currentLeg) {
      return res.status(400).json({
        success: false,
        message: `Current leg ${trip.currentLeg} not found`,
      });
    }

    // =========================================================
    // TRIP STATUS CHECK
    // =========================================================

    if (trip.tripStatus !== "Ready For Loading") {
      return res.status(400).json({
        success: false,
        message: `Trip currently ${trip.tripStatus}`,
      });
    }

    // =========================================================
    // CURRENT LEG STATUS CHECK
    // =========================================================

    if (currentLeg.legStatus !== "Ready For Loading") {
      return res.status(400).json({
        success: false,
        message: `Leg ${currentLeg.legNo} currently ${currentLeg.legStatus}`,
      });
    }

    // =========================================================
    // UPDATE CURRENT LEG
    // =========================================================

    currentLeg.legStatus = "Reached Pickup";

    currentLeg.pickupReachedAt = new Date();

    // UPDATE TRIP STATUS
    trip.tripStatus = "Reached Pickup";

    await trip.save();

    return res.status(200).json({
      success: true,
      message: `Vehicle reached pickup for Leg ${currentLeg.legNo}`,
      data: trip,
    });
  } catch (error) {
    console.error("reachedPickup error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Complete Loading
exports.completeLoading = async (req, res) => {
  try {
    const businessId = req.driver.businessId;

    const { tripId } = req.params;

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // =====================================================
    // MULTI LEG
    // =====================================================

    if (trip.journeyType === "Multi Leg") {
      const currentLegIndex = trip.currentLeg - 1;

      const currentLeg = trip.journeyLegs[currentLegIndex];

      if (!currentLeg) {
        return res.status(400).json({
          success: false,
          message: `Current leg ${trip.currentLeg} not found`,
        });
      }

      // =========================
      // TRIP STATUS CHECK
      // =========================

      if (trip.tripStatus !== "Reached Pickup") {
        return res.status(400).json({
          success: false,
          message: `Trip currently ${trip.tripStatus}`,
        });
      }

      // =========================
      // LEG STATUS CHECK
      // =========================

      if (currentLeg.legStatus !== "Reached Pickup") {
        return res.status(400).json({
          success: false,
          message: `Leg ${currentLeg.legNo} currently ${currentLeg.legStatus}`,
        });
      }

      // =========================
      // LOADING VALIDATION
      // =========================

      if (!req.body.loadingStartTime || !req.body.loadingEndTime) {
        return res.status(400).json({
          success: false,
          message: "Loading start time and loading end time are required",
        });
      }

      // =========================
      // UPDATE CURRENT LEG LOADING
      // =========================

      currentLeg.loading = {
        loadingStartTime: req.body.loadingStartTime,
        loadingEndTime: req.body.loadingEndTime,
        loadedWeight: req.body.loadedWeight,
        loadedBy: req.body.loadedBy,
        remarks: req.body.remarks,
        status: "Completed",
      };

      // =========================
      // UPDATE LEG STATUS
      // =========================

      currentLeg.legStatus = "Documents Pending";

      // =========================
      // UPDATE TRIP STATUS
      // =========================

      trip.tripStatus = "Documents Pending";

      await trip.save();

      return res.status(200).json({
        success: true,
        message: `Loading completed successfully for Leg ${currentLeg.legNo}`,
        data: trip,
      });
    }

    // =====================================================
    // NON MULTI LEG
    // =====================================================

    if (trip.tripStatus !== "Reached Pickup") {
      return res.status(400).json({
        success: false,
        message: `Trip currently ${trip.tripStatus}`,
      });
    }

    // =========================
    // GLOBAL LOADING
    // =========================

    trip.loading = {
      loadingStartTime: req.body.loadingStartTime,
      loadingEndTime: req.body.loadingEndTime,
      loadedWeight: req.body.loadedWeight,
      loadedBy: req.body.loadedBy,
      remarks: req.body.remarks,
      status: "Completed",
    };

    trip.tripStatus = "Documents Pending";

    await trip.save();

    return res.status(200).json({
      success: true,
      message: "Loading completed successfully",
      data: trip,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Trip Start
exports.startTrip = async (req, res) => {
  try {
    const businessId = req.driver.businessId;
    const driverId = req.driver.driverId;

    const { tripId } = req.params;
    const { startOdometer } = req.body;

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // =====================================
    // CURRENT LEG
    // =====================================

    const currentLegIndex = trip.currentLeg - 1;
    const currentLeg = trip.journeyLegs[currentLegIndex];

    if (!currentLeg) {
      return res.status(400).json({
        success: false,
        message: `Current leg ${trip.currentLeg} not found`,
      });
    }

    // =====================================
    // TRIP STATUS
    // =====================================

    if (trip.tripStatus !== "Ready To Start") {
      return res.status(400).json({
        success: false,
        message: `Trip currently ${trip.tripStatus}`,
      });
    }

    // =====================================
    // CURRENT LEG STATUS
    // =====================================

    if (currentLeg.legStatus !== "Ready To Start") {
      return res.status(400).json({
        success: false,
        message: `Leg ${currentLeg.legNo} currently ${currentLeg.legStatus}`,
      });
    }

    // =====================================
    // PRE TRIP INSPECTION
    // =====================================

    const inspection = await PreTripInspection.findOne({
      tripId: trip._id,
      businessId,
      inspectionStatus: "Passed",
    });

    if (!inspection) {
      return res.status(400).json({
        success: false,
        message: "Pre-trip inspection has not been completed",
      });
    }

    // =====================================
    // START ODOMETER
    // =====================================

    // if (startOdometer === undefined || startOdometer === null) {
    //   return res.status(400).json({
    //     success: false,
    //     message: "Start odometer reading is required",
    //   });
    // }

    // if (Number(startOdometer) < 0) {
    //   return res.status(400).json({
    //     success: false,
    //     message: "Start odometer cannot be negative",
    //   });
    // }

    // =====================================
    // VEHICLE
    // =====================================

    if (trip.fleetSource === "Own Fleet") {
      const vehicle = await Vehicle.findOne({
        _id: trip.vehicleId,
        businessId,
      });

      if (!vehicle) {
        return res.status(404).json({
          success: false,
          message: "Vehicle not found",
        });
      }

      if (vehicle.status !== "Reserved") {
        return res.status(400).json({
          success: false,
          message: `Vehicle currently ${vehicle.status}`,
        });
      }
    }

    // =====================================
    // VENDOR VEHICLE
    // =====================================

    if (trip.fleetSource === "Vendor") {
      const vendorVehicle = await VendorVehicle.findOne({
        _id: trip.vendorVehicleId,
        businessId,
      });

      if (!vendorVehicle) {
        return res.status(404).json({
          success: false,
          message: "Vendor vehicle not found",
        });
      }

      // Current VendorVehicle enum is:
      // Available, On Trip, Inactive
      //
      // If you have added "Reserved" to the schema,
      // change this check to Reserved.

      if (vendorVehicle.status !== "Reserved") {
        return res.status(400).json({
          success: false,
          message: `Vendor vehicle currently ${vendorVehicle.status}`,
        });
      }
    }

    // =====================================
    // DRIVER 1
    // =====================================

    const driver1 = await Driver.findOne({
      _id: currentLeg.driver1,
      businessId,
    });

    if (!driver1) {
      return res.status(404).json({
        success: false,
        message: "Primary driver not found",
      });
    }

    if (driver1.availableStatus !== "Reserved") {
      return res.status(400).json({
        success: false,
        message: `Primary driver currently ${driver1.availableStatus}`,
      });
    }

    // =====================================
    // DRIVER 2
    // =====================================

    let driver2 = null;

    if (currentLeg.driver2) {
      driver2 = await Driver.findOne({
        _id: currentLeg.driver2,
        businessId,
      });

      if (!driver2) {
        return res.status(404).json({
          success: false,
          message: "Second driver not found",
        });
      }

      if (driver2.availableStatus !== "Reserved") {
        return res.status(400).json({
          success: false,
          message: `Second driver currently ${driver2.availableStatus}`,
        });
      }
    }

    // =====================================
    // VERIFY REQUEST DRIVER
    // =====================================

    const isAssignedDriver =
      currentLeg.driver1?.toString() === driverId.toString() ||
      currentLeg.driver2?.toString() === driverId.toString();

    if (!isAssignedDriver) {
      return res.status(403).json({
        success: false,
        message:
          "Only the assigned driver of the current leg can start the trip",
      });
    }

    // =====================================
    // UPDATE CURRENT LEG
    // =====================================

    currentLeg.startTime = new Date();
    currentLeg.startOdometer = Number(startOdometer);
    currentLeg.legStatus = "In Transit";

    // =====================================
    // UPDATE TRIP
    // =====================================

    trip.tripStatus = "In Transit";

    await trip.save();

    // =====================================
    // VEHICLE STATUS
    // =====================================

    if (trip.fleetSource === "Own Fleet") {
      await Vehicle.findOneAndUpdate(
        {
          _id: trip.vehicleId,
          businessId,
        },
        {
          status: "On Trip",
        },
      );
    }

    if (trip.fleetSource === "Vendor") {
      await VendorVehicle.findOneAndUpdate(
        {
          _id: trip.vendorVehicleId,
          businessId,
        },
        {
          status: "On Trip",
        },
      );
    }

    // =====================================
    // DRIVER STATUS
    // =====================================

    await Driver.findOneAndUpdate(
      {
        _id: currentLeg.driver1,
        businessId,
      },
      {
        availableStatus: "On Trip",
      },
    );

    if (currentLeg.driver2) {
      await Driver.findOneAndUpdate(
        {
          _id: currentLeg.driver2,
          businessId,
        },
        {
          availableStatus: "On Trip",
        },
      );
    }

    return res.status(200).json({
      success: true,
      message: `Trip started successfully for Leg ${currentLeg.legNo}`,
      data: {
        tripId: trip._id,
        tripNo: trip.tripNo,
        currentLeg: trip.currentLeg,
        tripStatus: trip.tripStatus,
        legStatus: currentLeg.legStatus,
        startTime: currentLeg.startTime,
        startOdometer: currentLeg.startOdometer,
        driver1: currentLeg.driver1,
        driver2: currentLeg.driver2,
      },
    });
  } catch (error) {
    console.error("startTrip error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Trip reach destination
exports.arriveDestination = async (req, res) => {
  try {
    const businessId = req.driver.businessId;

    const { arrivalOdometer, remarks } = req.body;

    // -------------------------------------------------
    // FIND TRIP
    // -------------------------------------------------
    const trip = await Trip.findOne({
      _id: req.params.tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // -------------------------------------------------
    // TRIP STATUS VALIDATION
    // -------------------------------------------------
    if (trip.tripStatus !== "In Transit") {
      return res.status(400).json({
        success: false,
        message: `Trip currently ${trip.tripStatus}`,
      });
    }

    // -------------------------------------------------
    // GET CURRENT LEG
    // -------------------------------------------------
    const currentLegIndex = trip.currentLeg - 1;
    const currentLeg = trip.journeyLegs[currentLegIndex];

    if (!currentLeg) {
      return res.status(400).json({
        success: false,
        message: "Invalid current leg",
      });
    }

    // -------------------------------------------------
    // CURRENT LEG STATUS VALIDATION
    // -------------------------------------------------
    if (currentLeg.legStatus !== "In Transit") {
      return res.status(400).json({
        success: false,
        message: `Current leg currently ${currentLeg.legStatus}`,
      });
    }

    // -------------------------------------------------
    // ARRIVAL ODOMETER VALIDATION
    // -------------------------------------------------
    if (
      arrivalOdometer === undefined ||
      arrivalOdometer === null ||
      isNaN(arrivalOdometer) ||
      Number(arrivalOdometer) < 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid arrivalOdometer is required",
      });
    }

    // -------------------------------------------------
    // UPDATE CURRENT LEG
    // -------------------------------------------------
    currentLeg.arrivalTime = new Date();

    currentLeg.arrivalOdometer = Number(arrivalOdometer);

    if (remarks !== undefined) {
      currentLeg.arrivalRemarks = remarks;
    }

    currentLeg.legStatus = "Unloading";

    // -------------------------------------------------
    // UPDATE TRIP STATUS
    // -------------------------------------------------
    trip.tripStatus = "Unloading";

    await trip.save();

    // -------------------------------------------------
    // RESPONSE
    // -------------------------------------------------
    return res.status(200).json({
      success: true,
      message: `Vehicle arrived at destination for Leg ${currentLeg.legNo}`,
      data: {
        tripId: trip._id,
        tripNo: trip.tripNo,
        currentLeg: trip.currentLeg,
        tripStatus: trip.tripStatus,
        legNo: currentLeg.legNo,
        legStatus: currentLeg.legStatus,
        arrivalTime: currentLeg.arrivalTime,
        arrivalOdometer: currentLeg.arrivalOdometer,
        arrivalRemarks: currentLeg.arrivalRemarks,
      },
    });
  } catch (error) {
    console.error("arriveDestination error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Complete Unloading
// =====================================================
// COMPLETE UNLOADING
// Current Leg: Unloading → Delivery OTP Pending
// OR
// Multi Leg: Current Leg Completed → Next Leg Pre Trip Pending
// =====================================================

exports.completeUnloading = async (req, res) => {
  try {
    const businessId = req.driver.businessId;
    const { tripId } = req.params;

    const { unloadingBy, receiverName, receiverMobile, remarks } = req.body;

    // -------------------------------------------------
    // FIND TRIP
    // -------------------------------------------------
    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // -------------------------------------------------
    // TRIP STATUS VALIDATION
    // -------------------------------------------------
    if (trip.tripStatus !== "Unloading") {
      return res.status(400).json({
        success: false,
        message: `Trip currently ${trip.tripStatus}`,
      });
    }

    // -------------------------------------------------
    // GET CURRENT LEG
    // -------------------------------------------------
    const currentLegIndex = trip.currentLeg - 1;
    const leg = trip.journeyLegs[currentLegIndex];

    if (!leg) {
      return res.status(404).json({
        success: false,
        message: "Current journey leg not found",
      });
    }

    // -------------------------------------------------
    // CURRENT LEG STATUS VALIDATION
    // -------------------------------------------------
    if (leg.legStatus !== "Unloading") {
      return res.status(400).json({
        success: false,
        message: `Current leg currently ${leg.legStatus}`,
      });
    }

    // -------------------------------------------------
    // COMPLETE UNLOADING OF CURRENT LEG
    // -------------------------------------------------
    leg.unloading = {
      status: "Completed",
      completedAt: new Date(),
      unloadingBy,
      remarks,
    };

    // -------------------------------------------------
    // CURRENT LEG DISTANCE
    // Start → Arrival
    // -------------------------------------------------
    if (leg.arrivalOdometer !== undefined) {
      leg.distanceTravelled = Number(leg.arrivalOdometer);
    }

    // -------------------------------------------------
    // COMPLETE CURRENT LEG
    // -------------------------------------------------
    leg.legStatus = "Completed";
    leg.completedAt = new Date();

    // =================================================
    // RELEASE CURRENT LEG DRIVER 1
    // =================================================

    if (leg.driver1) {
      await Driver.findOneAndUpdate(
        {
          _id: leg.driver1,
          businessId,
          currentTripId: trip._id,
        },
        {
          $set: {
            availableStatus: "Available",
          },
          $unset: {
            currentTripId: 1,
          },
        },
      );
    }

    // =================================================
    // RELEASE CURRENT LEG DRIVER 2
    // =================================================

    if (leg.driver2) {
      await Driver.findOneAndUpdate(
        {
          _id: leg.driver2,
          businessId,
          currentTripId: trip._id,
        },
        {
          $set: {
            availableStatus: "Available",
          },
          $unset: {
            currentTripId: 1,
          },
        },
      );
    }

    const totalLegs = trip.journeyLegs.length;

    // =================================================
    // MORE LEGS AVAILABLE
    // =================================================

    if (trip.currentLeg < totalLegs) {
      trip.currentLeg = trip.currentLeg + 1;

      const nextLegIndex = trip.currentLeg - 1;
      const nextLeg = trip.journeyLegs[nextLegIndex];

      if (!nextLeg) {
        return res.status(400).json({
          success: false,
          message: "Next journey leg not found",
        });
      }

      // ------------------------------------------------
      // NEXT LEG STARTS FROM PRE TRIP PENDING
      // ------------------------------------------------
      nextLeg.legStatus = "Pre Trip Pending";

      trip.tripStatus = "Pre Trip Pending";
    }

    // =================================================
    // FINAL LEG COMPLETED
    // =================================================
    else {
      trip.tripStatus = "Completed";
      trip.completedAt = new Date();
    }

    // -------------------------------------------------
    // SAVE TRIP
    // -------------------------------------------------
    await trip.save();

    // -------------------------------------------------
    // RESPONSE
    // -------------------------------------------------
    return res.status(200).json({
      success: true,
      message:
        trip.currentLeg < totalLegs
          ? `Unloading completed for Leg ${leg.legNo}. Ready for Leg ${trip.currentLeg}.`
          : "Unloading completed.",
      data: {
        tripId: trip._id,
        tripNo: trip.tripNo,
        currentLeg: trip.currentLeg,
        tripStatus: trip.tripStatus,

        completedLeg: {
          legNo: leg.legNo,
          legStatus: leg.legStatus,
          unloading: leg.unloading,
          distanceTravelled: leg.distanceTravelled,
          completedAt: leg.completedAt,
        },

        nextLeg:
          trip.currentLeg < totalLegs
            ? {
                legNo: trip.currentLeg,
                legStatus: trip.journeyLegs[trip.currentLeg - 1].legStatus,
              }
            : null,
      },
    });
  } catch (error) {
    console.error("completeUnloading error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// verify delivery with otp
exports.verifyDeliveryOtp = async (req, res) => {
  try {
    const { businessId } = req.driver;
    const { tripId } = req.params;
    const { otp } = req.body;

    if (!otp) {
      return res.status(400).json({
        success: false,
        message: "OTP is required",
      });
    }

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    if (trip.tripStatus !== "Delivery OTP Pending") {
      return res.status(400).json({
        success: false,
        message: `Trip currently ${trip.tripStatus}`,
      });
    }

    if (!trip.deliveryOtp) {
      return res.status(400).json({
        success: false,
        message: "Delivery OTP not generated",
      });
    }

    if (trip.deliveryOtpExpiry < new Date()) {
      return res.status(400).json({
        success: false,
        message: "Delivery OTP has expired",
      });
    }

    if (trip.deliveryOtp !== otp) {
      return res.status(400).json({
        success: false,
        message: "Invalid Delivery OTP",
      });
    }

    // OTP Verified
    trip.deliveryOtpVerified = true;

    trip.deliveryOtp = null;
    trip.deliveryOtpExpiry = null;

    // Generate POD Number only once
    if (!trip.podNumber) {
      const count = await Trip.countDocuments({
        businessId,
      });

      const year = new Date().getFullYear();

      trip.podNumber = `POD-${year}-${String(count + 1).padStart(6, "0")}`;
    }

    trip.tripStatus = "Completed";

    await trip.save();

    return res.status(200).json({
      success: true,
      message: "Delivery OTP verified successfully",
      data: {
        tripId: trip._id,
        podNumber: trip.podNumber,
        tripStatus: trip.tripStatus,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Resend Delivery OTP
exports.resendDeliveryOtp = async (req, res) => {
  try {
    const { businessId } = req.driver;
    const { tripId } = req.params;

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    if (trip.tripStatus !== "Delivery OTP Pending") {
      return res.status(400).json({
        success: false,
        message: `Trip currently ${trip.tripStatus}`,
      });
    }

    // Generate New OTP

    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    trip.deliveryOtp = otp;

    trip.deliveryOtpExpiry = new Date(Date.now() + 5 * 60 * 1000);

    trip.deliveryOtpVerified = false;

    await trip.save();

    // TODO:
    // Send SMS
    // Mobile: trip.unloading.receiverMobile
    // OTP: otp

    return res.status(200).json({
      success: true,
      message: "Delivery OTP resent successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.closeTrip = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const { tripId } = req.params;

    // -------------------------------------------------
    // FIND TRIP
    // -------------------------------------------------
    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // -------------------------------------------------
    // TRIP MUST BE COMPLETED
    // -------------------------------------------------
    if (trip.tripStatus !== "Completed") {
      return res.status(400).json({
        success: false,
        message: `Trip currently ${trip.tripStatus}`,
      });
    }

    // -------------------------------------------------
    // ALL JOURNEY LEGS MUST BE COMPLETED
    // -------------------------------------------------
    const pendingLeg = trip.journeyLegs.find(
      (leg) => leg.legStatus !== "Completed",
    );

    if (pendingLeg) {
      return res.status(400).json({
        success: false,
        message: `Journey Leg ${pendingLeg.legNo} is not completed`,
      });
    }

    // -------------------------------------------------
    // POST TRIP INSPECTION
    // -------------------------------------------------
    // const inspection = await PostTripInspection.findOne({
    //   tripId: trip._id,
    //   businessId,
    // });

    // if (!inspection) {
    //   return res.status(400).json({
    //     success: false,
    //     message: "Post Trip Inspection not completed",
    //   });
    // }

    // // -------------------------------------------------
    // // POST TRIP INSPECTION MUST BE PASSED
    // // -------------------------------------------------
    // if (inspection.inspectionStatus !== "Passed") {
    //   return res.status(400).json({
    //     success: false,
    //     message: "Post Trip Inspection must be passed before closing the trip",
    //   });
    // }

    // =================================================
    // CLOSE TRIP
    // =================================================

    trip.tripStatus = "Closed";
    trip.closedAt = new Date();

    await trip.save();

    // =================================================
    // VEHICLE AVAILABLE
    // =================================================

    if (trip.fleetSource === "Own Fleet" && trip.vehicleId) {
      await Vehicle.findOneAndUpdate(
        {
          _id: trip.vehicleId,
          businessId,
        },
        {
          $set: {
            status: "Available",
          },
          $unset: {
            currentTripId: 1,
          },
        },
      );
    }

    // =================================================
    // VENDOR VEHICLE AVAILABLE
    // =================================================

    if (trip.fleetSource === "Vendor" && trip.vendorVehicleId) {
      await VendorVehicle.findOneAndUpdate(
        {
          _id: trip.vendorVehicleId,
        },
        {
          $set: {
            status: "Available",
          },
          $unset: {
            currentTripId: 1,
          },
        },
      );
    }

    // =================================================
    // CUSTOMER DASHBOARD
    // =================================================
    //
    // Customer is now stored per journey leg.
    // A trip may contain multiple customer legs.
    //
    // Update each customer's dashboard based on
    // the freight amount of that leg.
    // =================================================

    for (const leg of trip.journeyLegs) {
      if (leg.customerId) {
        await Customer.findOneAndUpdate(
          {
            _id: leg.customerId,
            businessId,
          },
          {
            $inc: {
              totalTrips: 1,
              totalRevenue: leg.estimatedFreightAmount || 0,
            },
          },
        );
      }
    }

    // =================================================
    // BROKER DASHBOARD
    // =================================================
    //
    // Broker is also stored per journey leg.
    //
    // Only legs coming through a broker are updated.
    // =================================================

    for (const leg of trip.journeyLegs) {
      if (leg.brokerId) {
        await Broker.findOneAndUpdate(
          {
            _id: leg.brokerId,
            businessId,
          },
          {
            $inc: {
              totalTrips: 1,
              totalCommission: leg.commissionAmount || 0,
            },
          },
        );
      }
    }

    // =================================================
    // RESPONSE
    // =================================================

    return res.status(200).json({
      success: true,
      message: "Trip closed successfully",
      data: {
        tripId: trip._id,
        tripNo: trip.tripNo,
        tripStatus: trip.tripStatus,
        completedAt: trip.completedAt,
        closedAt: trip.closedAt,
        totalLegs: trip.journeyLegs.length,
      },
    });
  } catch (error) {
    console.error("closeTrip error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* ===============================
   DASHBOARD
================================ */

exports.getTripDashboard = async (req, res) => {
  try {
    const businessId = req.user.businessId;

    const totalTrips = await Trip.countDocuments({
      businessId,
    });

    const preTripPending = await Trip.countDocuments({
      businessId,
      tripStatus: "Pre Trip Pending",
    });

    const readyToStart = await Trip.countDocuments({
      businessId,
      tripStatus: "Ready To Start",
    });

    const inTransit = await Trip.countDocuments({
      businessId,
      tripStatus: "In Transit",
    });

    const completed = await Trip.countDocuments({
      businessId,
      tripStatus: "Completed",
    });

    const revenue = await Trip.aggregate([
      {
        $match: {
          businessId: req.user.businessId,
        },
      },
      {
        $group: {
          _id: null,
          total: {
            $sum: "$freightAmount",
          },
        },
      },
    ]);

    res.json({
      success: true,
      data: {
        totalTrips,
        preTripPending,
        readyToStart,
        inTransit,
        completed,
        revenue: revenue[0]?.total || 0,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* ================================
 Trip Document
 =============================== */
exports.uploadTripDocument = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const userId = req.user.userId;

    const { tripId } = req.params;

    const { legNo, documentType, documentNumber, remarks } = req.body;

    // -------------------------------------------------
    // VALIDATE LEG NUMBER
    // -------------------------------------------------

    if (
      legNo === undefined ||
      legNo === null ||
      !Number.isInteger(Number(legNo)) ||
      Number(legNo) < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid legNo is required",
      });
    }

    const parsedLegNo = Number(legNo);

    // -------------------------------------------------
    // FIND TRIP
    // -------------------------------------------------

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // -------------------------------------------------
    // VALIDATE JOURNEY LEG
    // -------------------------------------------------

    const leg = trip.journeyLegs.find((item) => item.legNo === parsedLegNo);

    if (!leg) {
      return res.status(404).json({
        success: false,
        message: `Journey Leg ${parsedLegNo} not found`,
      });
    }

    // -------------------------------------------------
    // DOCUMENT TYPE
    // -------------------------------------------------

    if (!documentType) {
      return res.status(400).json({
        success: false,
        message: "Document type is required",
      });
    }

    // -------------------------------------------------
    // FILE
    // -------------------------------------------------

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Document file is required",
      });
    }

    // -------------------------------------------------
    // UNIQUE DOCUMENT TYPES
    // -------------------------------------------------

    const uniqueDocuments = [
      "EWAY_BILL",
      "INVOICE",
      "DELIVERY_CHALLAN",
      "LR",
      "WEIGHBRIDGE",
      "POD",
    ];

    if (uniqueDocuments.includes(documentType)) {
      const existingDocument = await TripDocument.findOne({
        businessId,
        tripId,
        legNo: parsedLegNo,
        documentType,
      });

      if (existingDocument) {
        return res.status(400).json({
          success: false,
          message: `${documentType} already uploaded for Leg ${parsedLegNo}`,
        });
      }
    }

    // -------------------------------------------------
    // UPLOAD FILE
    // -------------------------------------------------

    const filePath = await uploadFile(
      req.file,
      businessId,
      `trip-documents/${tripId}/leg-${parsedLegNo}`,
    );

    // -------------------------------------------------
    // SAVE DOCUMENT
    // -------------------------------------------------

    const document = await TripDocument.create({
      businessId,
      tripId,
      legNo: parsedLegNo,
      documentType,
      documentNumber,
      remarks,
      uploadedBy: userId,
      filePath,
    });

    return res.status(201).json({
      success: true,
      message: `Trip document uploaded successfully for Leg ${parsedLegNo}`,
      data: document,
    });
  } catch (error) {
    console.error("uploadTripDocument error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.bulkUploadTripDocuments = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const userId = req.user.userId;

    const { tripId } = req.params;
    const { legNo } = req.body;

    // -------------------------------------------------
    // VALIDATE LEG NUMBER
    // -------------------------------------------------

    if (
      legNo === undefined ||
      legNo === null ||
      !Number.isInteger(Number(legNo)) ||
      Number(legNo) < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid legNo is required",
      });
    }

    const parsedLegNo = Number(legNo);

    // -------------------------------------------------
    // FIND TRIP
    // -------------------------------------------------

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // -------------------------------------------------
    // VALIDATE JOURNEY LEG
    // -------------------------------------------------

    const leg = trip.journeyLegs.find((item) => item.legNo === parsedLegNo);

    if (!leg) {
      return res.status(404).json({
        success: false,
        message: `Journey Leg ${parsedLegNo} not found`,
      });
    }

    // -------------------------------------------------
    // DOCUMENT CONFIGURATION
    // -------------------------------------------------

    const documentConfigs = [
      {
        field: "ewayBill",
        type: "EWAY_BILL",
      },
      {
        field: "invoice",
        type: "INVOICE",
      },
      {
        field: "lr",
        type: "LR",
      },
      {
        field: "deliveryChallan",
        type: "DELIVERY_CHALLAN",
      },
    ];

    const uploadedDocuments = [];

    // -------------------------------------------------
    // PROCESS DOCUMENTS
    // -------------------------------------------------

    for (const config of documentConfigs) {
      const file = req.files?.[config.field]?.[0];

      if (!file) {
        continue;
      }

      // -----------------------------------------------
      // CHECK EXISTING DOCUMENT FOR THIS LEG
      // -----------------------------------------------

      const existingDocument = await TripDocument.findOne({
        businessId,
        tripId,
        legNo: parsedLegNo,
        documentType: config.type,
      });

      // -----------------------------------------------
      // UPLOAD NEW FILE
      // -----------------------------------------------

      const newFilePath = await uploadFile(
        file,
        businessId,
        `trip-documents/${tripId}/leg-${parsedLegNo}`,
      );

      // -----------------------------------------------
      // REPLACE EXISTING DOCUMENT
      // -----------------------------------------------

      if (existingDocument) {
        if (existingDocument.filePath) {
          await deleteFile(existingDocument.filePath, businessId);
        }

        existingDocument.filePath = newFilePath;
        existingDocument.uploadedBy = userId;

        await existingDocument.save();

        uploadedDocuments.push(existingDocument);
      }

      // -----------------------------------------------
      // CREATE NEW DOCUMENT
      // -----------------------------------------------
      else {
        const document = await TripDocument.create({
          businessId,
          tripId,
          legNo: parsedLegNo,
          documentType: config.type,
          uploadedBy: userId,
          filePath: newFilePath,
        });

        uploadedDocuments.push(document);
      }
    }

    return res.status(200).json({
      success: true,
      message: `Trip documents uploaded successfully for Leg ${parsedLegNo}`,
      legNo: parsedLegNo,
      totalDocuments: uploadedDocuments.length,
      data: uploadedDocuments,
    });
  } catch (error) {
    console.error("bulkUploadTripDocuments error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getTripDocuments = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const { tripId } = req.params;

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // -------------------------------------------------
    // OPTIONAL LEG FILTER
    // -------------------------------------------------

    const query = {
      businessId,
      tripId,
    };

    if (req.query.legNo !== undefined) {
      const parsedLegNo = Number(req.query.legNo);

      if (!Number.isInteger(parsedLegNo) || parsedLegNo < 1) {
        return res.status(400).json({
          success: false,
          message: "Invalid legNo",
        });
      }

      const leg = trip.journeyLegs.find((item) => item.legNo === parsedLegNo);

      if (!leg) {
        return res.status(404).json({
          success: false,
          message: `Journey Leg ${parsedLegNo} not found`,
        });
      }

      query.legNo = parsedLegNo;
    }

    // -------------------------------------------------
    // GET DOCUMENTS
    // -------------------------------------------------

    const documents = await TripDocument.find(query).sort({
      legNo: 1,
      createdAt: 1,
    });

    // -------------------------------------------------
    // SIGN FILE URLS
    // -------------------------------------------------

    const response = await Promise.all(
      documents.map(async (doc) => ({
        _id: doc._id,

        tripId: doc.tripId,

        legNo: doc.legNo,

        documentType: doc.documentType,

        documentNumber: doc.documentNumber,

        remarks: doc.remarks,

        uploadedBy: doc.uploadedBy,

        createdAt: doc.createdAt,

        fileUrl: await getSignedUrl(doc.filePath, businessId),
      })),
    );

    return res.status(200).json({
      success: true,
      data: response,
    });
  } catch (error) {
    console.error("getTripDocuments error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.updateTripDocument = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const { documentId } = req.params;

    // -------------------------------------------------
    // FIND DOCUMENT
    // -------------------------------------------------

    const document = await TripDocument.findOne({
      _id: documentId,
      businessId,
    });

    if (!document) {
      return res.status(404).json({
        success: false,
        message: "Document not found",
      });
    }

    // -------------------------------------------------
    // FIND TRIP
    // -------------------------------------------------

    const trip = await Trip.findOne({
      _id: document.tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // -------------------------------------------------
    // VALIDATE DOCUMENT LEG
    // -------------------------------------------------

    const leg = trip.journeyLegs.find((item) => item.legNo === document.legNo);

    if (!leg) {
      return res.status(404).json({
        success: false,
        message: `Journey Leg ${document.legNo} not found`,
      });
    }

    // -------------------------------------------------
    // UPDATE DOCUMENT NUMBER
    // -------------------------------------------------

    if (req.body.documentNumber !== undefined) {
      document.documentNumber = req.body.documentNumber;
    }

    // -------------------------------------------------
    // UPDATE REMARKS
    // -------------------------------------------------

    if (req.body.remarks !== undefined) {
      document.remarks = req.body.remarks;
    }

    // -------------------------------------------------
    // REPLACE FILE
    // -------------------------------------------------

    if (req.file) {
      const oldFilePath = document.filePath;

      const newFilePath = await uploadFile(
        req.file,
        businessId,
        `trip-documents/${document.tripId}/leg-${document.legNo}`,
      );

      document.filePath = newFilePath;

      if (oldFilePath) {
        await deleteFile(oldFilePath, businessId);
      }
    }

    await document.save();

    return res.status(200).json({
      success: true,
      message: `Trip document updated successfully for Leg ${document.legNo}`,
      data: document,
    });
  } catch (error) {
    console.error("updateTripDocument error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.deleteTripDocument = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const { documentId } = req.params;

    // -------------------------------------------------
    // FIND DOCUMENT
    // -------------------------------------------------

    const document = await TripDocument.findOne({
      _id: documentId,
      businessId,
    });

    if (!document) {
      return res.status(404).json({
        success: false,
        message: "Document not found",
      });
    }

    // -------------------------------------------------
    // DELETE FROM GCS
    // -------------------------------------------------

    if (document.filePath) {
      await deleteFile(document.filePath, businessId);
    }

    // -------------------------------------------------
    // DELETE FROM MONGODB
    // -------------------------------------------------

    await document.deleteOne();

    return res.status(200).json({
      success: true,
      message: `Document deleted successfully from Leg ${document.legNo}`,
    });
  } catch (error) {
    console.error("deleteTripDocument error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* =========================================
   Weighbridge 
   ========================================*/
exports.completeWeighbridge = async (req, res) => {
  try {
    const { businessId, driverId } = req.driver;
    const { tripId } = req.params;

    const {
      grossWeight,
      ticketNumber,
      uom,
      weighbridgeName,
      weighbridgeFee,
      remarks,
    } = req.body;

    // =========================================================
    // VALIDATE DRIVER CONTEXT
    // =========================================================

    if (!businessId || !driverId) {
      return res.status(401).json({
        success: false,
        message: "Driver authentication details are missing",
      });
    }

    // =========================================================
    // FIND TRIP
    // =========================================================

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // =========================================================
    // GET CURRENT LEG
    // =========================================================

    const currentLegIndex = Number(trip.currentLeg) - 1;

    const currentLeg = trip.journeyLegs?.[currentLegIndex];

    if (!currentLeg) {
      return res.status(400).json({
        success: false,
        message: `Current leg ${trip.currentLeg} not found`,
      });
    }

    // =========================================================
    // TRIP STATUS CHECK
    // =========================================================

    if (trip.tripStatus !== "Documents Pending") {
      return res.status(400).json({
        success: false,
        message: `Trip currently ${trip.tripStatus}`,
      });
    }

    // =========================================================
    // LEG STATUS CHECK
    // =========================================================

    if (currentLeg.legStatus !== "Documents Pending") {
      return res.status(400).json({
        success: false,
        message: `Leg ${currentLeg.legNo} currently ${currentLeg.legStatus}`,
      });
    }

    // =========================================================
    // DRIVER VALIDATION
    // =========================================================

    const isDriverAssigned =
      currentLeg.driver1?.toString() === driverId.toString() ||
      currentLeg.driver2?.toString() === driverId.toString();

    if (!isDriverAssigned) {
      return res.status(403).json({
        success: false,
        message:
          "Only the assigned driver of the current leg can complete the weighbridge process",
      });
    }

    // =========================================================
    // PREVENT DUPLICATE WEIGHBRIDGE
    // =========================================================

    if (currentLeg.weighbridge?.status === "Completed") {
      return res.status(400).json({
        success: false,
        message: `Weighbridge details already submitted for Leg ${currentLeg.legNo}`,
      });
    }

    // =========================================================
    // VALIDATE GROSS WEIGHT
    // =========================================================

    const parsedGrossWeight = Number(grossWeight);

    if (
      grossWeight === undefined ||
      grossWeight === null ||
      grossWeight === "" ||
      Number.isNaN(parsedGrossWeight) ||
      parsedGrossWeight < 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid gross weight is required",
      });
    }

    // =========================================================
    // VALIDATE WEIGHBRIDGE FEE
    // =========================================================

    const parsedWeighbridgeFee =
      weighbridgeFee === undefined ||
      weighbridgeFee === null ||
      weighbridgeFee === ""
        ? 0
        : Number(weighbridgeFee);

    if (Number.isNaN(parsedWeighbridgeFee) || parsedWeighbridgeFee < 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid weighbridge fee",
      });
    }

    // =========================================================
    // UPLOAD RECEIPT
    // =========================================================

    let receiptPath = null;

    if (req.file) {
      // File was actually uploaded.
      // Only then access originalname.
      if (!req.file.originalname) {
        return res.status(400).json({
          success: false,
          message: "Invalid weighbridge receipt file",
        });
      }

      receiptPath = await uploadFile(
        req.file,
        businessId,
        `trip-documents/${tripId}/leg-${currentLeg.legNo}/weighbridge`,
      );
    }

    // =========================================================
    // SAVE WEIGHBRIDGE DETAILS
    // =========================================================

    currentLeg.weighbridge = {
      status: "Completed",

      grossWeight: parsedGrossWeight,

      uom: uom || "",

      ticketNumber: ticketNumber || "",

      weighbridgeName: weighbridgeName || "",

      weighbridgeFee: parsedWeighbridgeFee,

      receiptPath,

      remarks: remarks || "",

      measuredAt: new Date(),

      measuredBy: driverId,
    };

    // =========================================================
    // ADD WEIGHBRIDGE EXPENSE TO CURRENT LEG
    // =========================================================

    if (parsedWeighbridgeFee > 0) {
      if (!Array.isArray(currentLeg.tripExpense)) {
        currentLeg.tripExpense = [];
      }

      currentLeg.tripExpense.push({
        expenseType: "Weighbridge",
        amount: parsedWeighbridgeFee,
        date: new Date(),
        remarks: remarks || "",
      });

      // =======================================================
      // ADD WEIGHBRIDGE EXPENSE TO TRIP LEVEL EXPENSE HISTORY
      // =======================================================

      if (!Array.isArray(trip.totalExpenseEntries)) {
        trip.totalExpenseEntries = [];
      }

      trip.totalExpenseEntries.push({
        expenseType: "Weighbridge",
        amount: parsedWeighbridgeFee,
        date: new Date(),
        remarks: remarks || "",
      });

      // =======================================================
      // UPDATE TOTAL EXPENSE
      // =======================================================

      trip.totalExpense = Number(trip.totalExpense || 0) + parsedWeighbridgeFee;
    }

    // =========================================================
    // UPDATE CURRENT LEG STATUS
    // =========================================================

    currentLeg.legStatus = "Ready To Start";

    // =========================================================
    // UPDATE TRIP STATUS
    // =========================================================

    trip.tripStatus = "Ready To Start";

    // =========================================================
    // SAVE TRIP
    // =========================================================

    await trip.save();

    // =========================================================
    // RESPONSE
    // =========================================================

    return res.status(200).json({
      success: true,
      message: `Weighbridge completed successfully for Leg ${currentLeg.legNo}`,

      data: {
        tripId: trip._id,

        tripNo: trip.tripNo,

        currentLeg: trip.currentLeg,

        tripStatus: trip.tripStatus,

        legStatus: currentLeg.legStatus,

        totalExpense: trip.totalExpense,

        weighbridge: currentLeg.weighbridge,

        tripExpense: currentLeg.tripExpense,
      },
    });
  } catch (error) {
    console.error("completeWeighbridge error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getWeighbridge = async (req, res) => {
  try {
    const businessId = req.user?.businessId || req.driver?.businessId;
    const { tripId } = req.params;

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // Get current leg
    const currentLegIndex = trip.currentLeg - 1;
    const currentLeg = trip.journeyLegs[currentLegIndex];

    if (!currentLeg) {
      return res.status(400).json({
        success: false,
        message: `Current leg ${trip.currentLeg} not found`,
      });
    }

    // Weighbridge must be completed
    if (
      !currentLeg.weighbridge ||
      currentLeg.weighbridge.status !== "Completed"
    ) {
      return res.status(404).json({
        success: false,
        message: `Weighbridge details not found for Leg ${currentLeg.legNo}`,
      });
    }

    // Generate signed receipt URL only when receipt exists
    let receiptUrl = null;

    if (currentLeg.weighbridge.receiptPath) {
      receiptUrl = await getSignedUrl(
        currentLeg.weighbridge.receiptPath,
        businessId,
      );
    }

    const weighbridge = {
      ...currentLeg.weighbridge.toObject(),
      receiptUrl,
    };

    return res.status(200).json({
      success: true,
      data: {
        tripId: trip._id,
        tripNo: trip.tripNo,

        currentLeg: trip.currentLeg,
        legNo: currentLeg.legNo,

        tripStatus: trip.tripStatus,
        legStatus: currentLeg.legStatus,

        weighbridge,

        // Include expense information because
        // completeWeighbridge can add the weighbridge fee
        tripExpense: currentLeg.tripExpense,
        totalExpenseEntries: trip.totalExpenseEntries,
        totalExpense: trip.totalExpense,
      },
    });
  } catch (error) {
    console.error("getWeighbridge error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.updateWeighbridge = async (req, res) => {
  try {
    const { businessId, driverId } = req.driver;
    const { tripId } = req.params;

    const {
      grossWeight,
      uom,
      ticketNumber,
      weighbridgeName,
      weighbridgeFee,
      remarks,
    } = req.body;

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // Get current leg
    const currentLegIndex = trip.currentLeg - 1;
    const currentLeg = trip.journeyLegs[currentLegIndex];

    if (!currentLeg) {
      return res.status(400).json({
        success: false,
        message: `Current leg ${trip.currentLeg} not found`,
      });
    }

    // Weighbridge must already be completed
    if (
      !currentLeg.weighbridge ||
      currentLeg.weighbridge.status !== "Completed"
    ) {
      return res.status(404).json({
        success: false,
        message: `Weighbridge details not found for Leg ${currentLeg.legNo}`,
      });
    }

    // Only current-leg assigned driver can update
    const isDriverAssigned =
      currentLeg.driver1?.toString() === driverId.toString() ||
      currentLeg.driver2?.toString() === driverId.toString();

    if (!isDriverAssigned) {
      return res.status(403).json({
        success: false,
        message:
          "Only the assigned driver of the current leg can update weighbridge",
      });
    }

    /*
     * Keep existing receipt if no new file is uploaded.
     * If a new receipt is uploaded, replace the old receipt.
     */
    let receiptPath = currentLeg.weighbridge.receiptPath;

    if (req.file) {
      receiptPath = await replaceFile(
        req.file,
        businessId,
        `trip-documents/${tripId}/leg-${currentLeg.legNo}/weighbridge`,
        currentLeg.weighbridge.receiptPath,
      );
    }

    // Update only provided weighbridge fields
    if (grossWeight !== undefined) {
      currentLeg.weighbridge.grossWeight = grossWeight;
    }

    if (uom !== undefined) {
      currentLeg.weighbridge.uom = uom;
    }

    if (ticketNumber !== undefined) {
      currentLeg.weighbridge.ticketNumber = ticketNumber;
    }

    if (weighbridgeName !== undefined) {
      currentLeg.weighbridge.weighbridgeName = weighbridgeName;
    }

    if (weighbridgeFee !== undefined) {
      currentLeg.weighbridge.weighbridgeFee = weighbridgeFee;
    }

    if (remarks !== undefined) {
      currentLeg.weighbridge.remarks = remarks;
    }

    if (req.file) {
      currentLeg.weighbridge.receiptPath = receiptPath;
    }

    /*
     * IMPORTANT:
     * Keep the weighbridge completed.
     * Updating the details must NOT move the leg/trip
     * back to Documents Pending or Pending weighbridge.
     */
    currentLeg.weighbridge.status = "Completed";

    currentLeg.weighbridge.measuredAt = new Date();
    currentLeg.weighbridge.measuredBy = driverId;

    await trip.save();

    // Generate fresh signed URL for response
    let receiptUrl = null;

    if (currentLeg.weighbridge.receiptPath) {
      receiptUrl = await getSignedUrl(
        currentLeg.weighbridge.receiptPath,
        businessId,
      );
    }

    const weighbridge = {
      ...currentLeg.weighbridge.toObject(),
      receiptUrl,
    };

    return res.status(200).json({
      success: true,
      message: `Weighbridge updated successfully for Leg ${currentLeg.legNo}`,
      data: {
        tripId: trip._id,
        tripNo: trip.tripNo,

        currentLeg: trip.currentLeg,
        legNo: currentLeg.legNo,

        tripStatus: trip.tripStatus,
        legStatus: currentLeg.legStatus,

        weighbridge,

        tripExpense: currentLeg.tripExpense,
        totalExpenseEntries: trip.totalExpenseEntries,
        totalExpense: trip.totalExpense,
      },
    });
  } catch (error) {
    console.error("updateWeighbridge error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* ==========================================
   Fuel Entry
============================================*/
exports.createFuelEntry = async (req, res) => {
  try {
    const { businessId, driverId } = req.driver || {};
    const { tripId } = req.params;

    const {
      fuelStation,
      location,
      fuelType,
      quantity,
      rate,
      paymentMode,
      billNo,
      remarks,
    } = req.body || {};

    // =========================================================
    // VALIDATE DRIVER CONTEXT
    // =========================================================

    if (!businessId || !driverId) {
      return res.status(401).json({
        success: false,
        message: "Driver authentication details are missing",
      });
    }

    // =========================================================
    // VALIDATE FUEL TYPE
    // =========================================================

    const allowedFuelTypes = ["Diesel", "Petrol", "CNG", "LNG", "EV"];

    if (!fuelType) {
      return res.status(400).json({
        success: false,
        message: "Fuel type is required",
      });
    }

    if (!allowedFuelTypes.includes(fuelType)) {
      return res.status(400).json({
        success: false,
        message: `Invalid fuel type. Allowed values: ${allowedFuelTypes.join(
          ", ",
        )}`,
      });
    }

    // =========================================================
    // VALIDATE QUANTITY
    // =========================================================

    const parsedQuantity = Number(quantity);

    if (
      quantity === undefined ||
      quantity === null ||
      quantity === "" ||
      Number.isNaN(parsedQuantity) ||
      parsedQuantity <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid fuel quantity greater than 0 is required",
      });
    }

    // =========================================================
    // VALIDATE RATE
    // =========================================================

    const parsedRate = Number(rate);

    if (
      rate === undefined ||
      rate === null ||
      rate === "" ||
      Number.isNaN(parsedRate) ||
      parsedRate < 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid fuel rate is required",
      });
    }

    // =========================================================
    // FIND TRIP
    // =========================================================

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // =========================================================
    // GET CURRENT JOURNEY LEG
    // =========================================================

    const currentLegIndex = Number(trip.currentLeg) - 1;

    const currentLeg = trip.journeyLegs?.[currentLegIndex];

    if (!currentLeg) {
      return res.status(400).json({
        success: false,
        message: `Current leg ${trip.currentLeg} not found`,
      });
    }

    // =========================================================
    // STATUS VALIDATION
    // =========================================================

    if (
      trip.tripStatus !== "In Transit" ||
      currentLeg.legStatus !== "In Transit"
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Fuel entry is allowed only when the current leg is In Transit",
      });
    }

    // =========================================================
    // DRIVER VALIDATION
    // =========================================================

    const isAssignedDriver =
      currentLeg.driver1?.toString() === driverId.toString() ||
      currentLeg.driver2?.toString() === driverId.toString();

    if (!isAssignedDriver) {
      return res.status(403).json({
        success: false,
        message:
          "Only a driver assigned to the current journey leg can add fuel",
      });
    }

    // =========================================================
    // CALCULATE AMOUNT
    // =========================================================

    const amount = parsedQuantity * parsedRate;

    // =========================================================
    // FUEL BILL IS OPTIONAL
    // =========================================================

    let billPath = null;

    if (req.file) {
      // Make sure the uploaded file is valid
      if (!req.file.originalname) {
        return res.status(400).json({
          success: false,
          message: "Invalid fuel bill file",
        });
      }

      billPath = await uploadFile(
        req.file,
        businessId,
        `trip-documents/${tripId}/leg-${currentLeg.legNo}/fuel`,
      );
    }

    // =========================================================
    // CREATE FUEL ENTRY
    // =========================================================

    const fuel = await FuelEntry.create({
      businessId,
      tripId,
      legNo: currentLeg.legNo,
      driverId,

      fuelStation,
      location,
      fuelType,

      quantity: parsedQuantity,
      rate: parsedRate,
      amount,

      paymentMode,
      billNo,

      // Only store billPath when a bill was uploaded
      ...(billPath && {
        billPath,
      }),

      remarks,
    });

    // =========================================================
    // UPDATE TOTAL FUEL QUANTITY
    // =========================================================

    trip.totalFuelQuantity =
      Number(trip.totalFuelQuantity || 0) + parsedQuantity;

    // =========================================================
    // UPDATE TOTAL FUEL COST
    // =========================================================

    trip.totalFuelCost = Number(trip.totalFuelCost || 0) + amount;

    // =========================================================
    // TOTAL FUEL ENTRIES
    // =========================================================

    /*
     * totalFuelEntries is an embedded array in Trip.
     * Therefore DO NOT do:
     *
     * trip.totalFuelEntries = ... + 1
     */

    if (!Array.isArray(trip.totalFuelEntries)) {
      trip.totalFuelEntries = [];
    }

    trip.totalFuelEntries.push({
      fuelEntryId: fuel._id,
      date: new Date(),
      quantity: parsedQuantity,
      amount,
      remarks: remarks || "",
    });

    // =========================================================
    // SAVE TRIP
    // =========================================================

    await trip.save();

    // =========================================================
    // RESPONSE
    // =========================================================

    return res.status(201).json({
      success: true,
      message: "Fuel entry added successfully",

      data: {
        fuel,

        totalFuelQuantity: trip.totalFuelQuantity,

        totalFuelCost: trip.totalFuelCost,

        totalFuelEntries: trip.totalFuelEntries,
      },
    });
  } catch (error) {
    console.error("createFuelEntry error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to create fuel entry",
    });
  }
};

exports.getTripFuelEntries = async (req, res) => {
  try {
    const businessId = req.user?.businessId || req.driver?.businessId;
    const { tripId } = req.params;

    if (!businessId) {
      return res.status(401).json({
        success: false,
        message: "Business authentication details are missing",
      });
    }

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    const query = {
      businessId,
      tripId,
    };

    // Optional leg filter
    if (req.query.legNo !== undefined) {
      const parsedLegNo = Number(req.query.legNo);

      if (!Number.isInteger(parsedLegNo) || parsedLegNo < 1) {
        return res.status(400).json({
          success: false,
          message: "Invalid legNo",
        });
      }

      const leg = trip.journeyLegs?.find(
        (item) => Number(item.legNo) === parsedLegNo,
      );

      if (!leg) {
        return res.status(404).json({
          success: false,
          message: `Journey Leg ${parsedLegNo} not found`,
        });
      }

      query.legNo = parsedLegNo;
    }

    const entries = await FuelEntry.find(query)
      .populate("driverId", "driverId name mobile")
      .sort({
        legNo: 1,
        createdAt: -1,
      });

    const response = await Promise.all(
      entries.map(async (fuel) => {
        const data = fuel.toObject();

        data.billUrl = fuel.billPath
          ? await getSignedUrl(fuel.billPath, businessId)
          : null;

        return data;
      }),
    );

    return res.status(200).json({
      success: true,
      count: response.length,
      data: response,
    });
  } catch (error) {
    console.error("getTripFuelEntries error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to get fuel entries",
    });
  }
};

exports.getFuelEntry = async (req, res) => {
  try {
    const businessId = req.user?.businessId || req.driver?.businessId;
    const { fuelId } = req.params;

    if (!businessId) {
      return res.status(401).json({
        success: false,
        message: "Business authentication details are missing",
      });
    }

    const fuel = await FuelEntry.findOne({
      _id: fuelId,
      businessId,
    })
      .populate("driverId", "driverId name mobile")
      .populate("tripId", "tripNo tripStatus currentLeg journeyType");

    if (!fuel) {
      return res.status(404).json({
        success: false,
        message: "Fuel entry not found",
      });
    }

    const response = fuel.toObject();

    response.billUrl = fuel.billPath
      ? await getSignedUrl(fuel.billPath, businessId)
      : null;

    return res.status(200).json({
      success: true,
      data: response,
    });
  } catch (error) {
    console.error("getFuelEntry error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to get fuel entry",
    });
  }
};

exports.updateFuelEntry = async (req, res) => {
  try {
    const { businessId, driverId } = req.driver || {};
    const { fuelId } = req.params;

    const {
      fuelStation,
      location,
      fuelType,
      quantity,
      rate,
      paymentMode,
      billNo,
      remarks,
    } = req.body || {};

    if (!businessId || !driverId) {
      return res.status(401).json({
        success: false,
        message: "Driver authentication details are missing",
      });
    }

    const fuel = await FuelEntry.findOne({
      _id: fuelId,
      businessId,
    });

    if (!fuel) {
      return res.status(404).json({
        success: false,
        message: "Fuel entry not found",
      });
    }

    // Only the driver who originally created the entry can update it
    if (fuel.driverId?.toString() !== driverId.toString()) {
      return res.status(403).json({
        success: false,
        message: "Only the driver who created this fuel entry can update it",
      });
    }

    const trip = await Trip.findOne({
      _id: fuel.tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    const leg = trip.journeyLegs?.find(
      (item) => Number(item.legNo) === Number(fuel.legNo),
    );

    if (!leg) {
      return res.status(404).json({
        success: false,
        message: `Journey Leg ${fuel.legNo} not found`,
      });
    }

    const allowedFuelTypes = ["Diesel", "Petrol", "CNG", "LNG", "EV"];

    const newFuelType = fuelType !== undefined ? fuelType : fuel.fuelType;

    const newQuantity =
      quantity !== undefined ? Number(quantity) : Number(fuel.quantity);

    const newRate = rate !== undefined ? Number(rate) : Number(fuel.rate);

    // ==============================
    // VALIDATION
    // ==============================

    if (!newFuelType) {
      return res.status(400).json({
        success: false,
        message: "Fuel type is required",
      });
    }

    if (!allowedFuelTypes.includes(newFuelType)) {
      return res.status(400).json({
        success: false,
        message: `Invalid fuel type. Allowed values: ${allowedFuelTypes.join(", ")}`,
      });
    }

    if (
      quantity !== undefined &&
      (quantity === "" || Number.isNaN(newQuantity) || newQuantity <= 0)
    ) {
      return res.status(400).json({
        success: false,
        message: "Fuel quantity must be greater than 0",
      });
    }

    if (
      rate !== undefined &&
      (rate === "" || Number.isNaN(newRate) || newRate < 0)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid fuel rate",
      });
    }

    // ==============================
    // BILL
    // ==============================

    let billPath = fuel.billPath || null;

    if (req.file) {
      if (!req.file.originalname) {
        return res.status(400).json({
          success: false,
          message: "Invalid fuel bill file",
        });
      }

      billPath = await replaceFile(
        req.file,
        businessId,
        `trip-documents/${trip._id}/leg-${fuel.legNo}/fuel`,
        fuel.billPath,
      );
    }

    // ==============================
    // CALCULATE NEW AMOUNT
    // ==============================

    const newAmount = newQuantity * newRate;

    // ==============================
    // UPDATE FUEL ENTRY
    // ==============================

    fuel.fuelStation =
      fuelStation !== undefined ? fuelStation : fuel.fuelStation;

    fuel.location = location !== undefined ? location : fuel.location;

    fuel.fuelType = newFuelType;

    fuel.quantity = newQuantity;

    fuel.rate = newRate;

    fuel.amount = newAmount;

    fuel.paymentMode =
      paymentMode !== undefined ? paymentMode : fuel.paymentMode;

    fuel.billNo = billNo !== undefined ? billNo : fuel.billNo;

    fuel.billPath = billPath;

    fuel.remarks = remarks !== undefined ? remarks : fuel.remarks;

    await fuel.save();

    // ==============================
    // UPDATE TRIP TOTALS
    // ==============================

    const entries = await FuelEntry.find({
      businessId,
      tripId: trip._id,
    });

    trip.totalFuelQuantity = entries.reduce(
      (sum, item) => sum + Number(item.quantity || 0),
      0,
    );

    trip.totalFuelCost = entries.reduce(
      (sum, item) => sum + Number(item.amount || 0),
      0,
    );

    // ==============================
    // UPDATE EMBEDDED FUEL HISTORY
    // ==============================

    if (!Array.isArray(trip.totalFuelEntries)) {
      trip.totalFuelEntries = [];
    }

    const fuelHistoryEntry = trip.totalFuelEntries.find(
      (item) =>
        item.fuelEntryId && item.fuelEntryId.toString() === fuel._id.toString(),
    );

    if (fuelHistoryEntry) {
      fuelHistoryEntry.quantity = newQuantity;
      fuelHistoryEntry.amount = newAmount;
      fuelHistoryEntry.remarks =
        remarks !== undefined ? remarks : fuelHistoryEntry.remarks;
    } else {
      /*
       * Fallback for old records that were created
       * before fuelEntryId was added.
       *
       * If no matching history entry exists,
       * create one for this FuelEntry.
       */
      trip.totalFuelEntries.push({
        fuelEntryId: fuel._id,
        date: fuel.createdAt || new Date(),
        quantity: newQuantity,
        amount: newAmount,
        remarks: remarks || "",
      });
    }

    await trip.save();

    // ==============================
    // RESPONSE
    // ==============================

    return res.status(200).json({
      success: true,
      message: "Fuel entry updated successfully",
      data: {
        fuel,
        totalFuelQuantity: trip.totalFuelQuantity,
        totalFuelCost: trip.totalFuelCost,
        totalFuelEntries: trip.totalFuelEntries,
      },
    });
  } catch (error) {
    console.error("updateFuelEntry error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to update fuel entry",
    });
  }
};

/* =========================================
   POD
==========================================*/
// Upload POD
exports.uploadPod = async (req, res) => {
  try {
    const { businessId, driverId } = req.driver;
    const { tripId } = req.params;

    const { receiverName, receiverMobile, podNumber, remarks } = req.body;

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    if (trip.tripStatus !== "POD Pending") {
      return res.status(400).json({
        success: false,
        message: `Trip currently ${trip.tripStatus}`,
      });
    }

    // Driver validation

    if (
      trip.driver1?.toString() !== driverId &&
      trip.driver2?.toString() !== driverId
    ) {
      return res.status(403).json({
        success: false,
        message: "Only the assigned driver can upload POD",
      });
    }

    // Required fields

    if (!receiverName || !receiverMobile || !podNumber) {
      return res.status(400).json({
        success: false,
        message: "Receiver name, receiver mobile and POD number are required",
      });
    }

    if (!req.files || !req.files.pod) {
      return res.status(400).json({
        success: false,
        message: "Signed POD document is required",
      });
    }

    // Duplicate check

    const existingPod = await Pod.findOne({
      businessId,
      tripId,
    });

    if (existingPod) {
      return res.status(400).json({
        success: false,
        message: "POD already uploaded for this trip",
      });
    }

    // Upload POD

    const podPath = await uploadFile(
      req.files.pod[0],
      businessId,
      `trip-documents/${tripId}/pod`,
    );

    // Invoice (Optional)

    let invoicePath = null;

    if (req.files.invoice) {
      invoicePath = await uploadFile(
        req.files.invoice[0],
        businessId,
        `trip-documents/${tripId}/pod`,
      );
    }

    // Delivery Challan (Optional)

    let deliveryChallanPath = null;

    if (req.files.deliveryChallan) {
      deliveryChallanPath = await uploadFile(
        req.files.deliveryChallan[0],
        businessId,
        `trip-documents/${tripId}/pod`,
      );
    }

    const pod = await Pod.create({
      businessId,
      tripId,
      driverId,
      receiverName,
      receiverMobile,
      podNumber,
      podPath,
      invoicePath,
      deliveryChallanPath,
      remarks,
      status: "Uploaded",
    });

    // Update Trip

    trip.tripStatus = "Delivery Completed";

    trip.endTime = new Date();

    await trip.save();

    return res.status(201).json({
      success: true,
      message: "POD uploaded successfully",
      data: pod,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* =========================================
  Trip Expense
==========================================*/
exports.createTripExpense = async (req, res) => {
  try {
    const { expenseType, amount, remarks } = req.body;

    const { tripId } = req.params;

    // =========================================================
    // AUTH
    // =========================================================
    const businessId = req.driver?.businessId;
    const driverId = req.driver?.driverId;

    if (!businessId) {
      return res.status(400).json({
        success: false,
        message: "Business ID not found in authentication",
      });
    }

    if (!driverId) {
      return res.status(400).json({
        success: false,
        message: "Driver ID not found in authentication",
      });
    }

    if (!tripId) {
      return res.status(400).json({
        success: false,
        message: "tripId is required",
      });
    }

    if (!expenseType) {
      return res.status(400).json({
        success: false,
        message: "expenseType is required",
      });
    }

    // =========================================================
    // EXPENSE TYPE
    // =========================================================
    const normalizedExpenseType = String(expenseType).trim();

    const allowedExpenseTypes = [
      "Loading",
      "Unloading",
      "Parking",
      "Repair",
      "Miscellaneous",
      "PC",
    ];

    if (!allowedExpenseTypes.includes(normalizedExpenseType)) {
      return res.status(400).json({
        success: false,
        message: `Invalid expenseType. Allowed values: ${allowedExpenseTypes.join(
          ", ",
        )}`,
      });
    }

    // =========================================================
    // AMOUNT
    // =========================================================
    const numericAmount = Number(amount);

    if (!Number.isFinite(numericAmount) || numericAmount < 0) {
      return res.status(400).json({
        success: false,
        message: "Valid expense amount is required",
      });
    }

    if (normalizedExpenseType === "PC" && numericAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: "PC amount must be greater than 0",
      });
    }

    // =========================================================
    // FIND TRIP
    // =========================================================
    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // =========================================================
    // CURRENT LEG
    // =========================================================
    if (!trip.currentLeg) {
      return res.status(400).json({
        success: false,
        message: "Current journey leg is not available",
      });
    }

    const currentLegIndex = Number(trip.currentLeg) - 1;

    if (
      currentLegIndex < 0 ||
      !trip.journeyLegs ||
      !trip.journeyLegs[currentLegIndex]
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid current journey leg",
      });
    }

    const currentLeg = trip.journeyLegs[currentLegIndex];

    // =========================================================
    // DRIVER VALIDATION
    // =========================================================
    const assignedDriverId = currentLeg.driver1;

    if (!assignedDriverId) {
      return res.status(400).json({
        success: false,
        message: "No driver is assigned to the current journey leg",
      });
    }

    if (String(assignedDriverId) !== String(driverId)) {
      return res.status(403).json({
        success: false,
        message: "You are not assigned to the current journey leg",
      });
    }

    // =========================================================
    // BILL FILE
    // =========================================================
    let billFile = null;

    if (req.file) {
      billFile = req.file;

      console.log("Expense bill file:", {
        fieldname: req.file.fieldname,
        originalname: req.file.originalname,
        encoding: req.file.encoding,
        mimetype: req.file.mimetype,
        size: req.file.size,
      });
    }

    // =========================================================
    // LOADING / UNLOADING DUPLICATE VALIDATION
    // =========================================================
    if (
      normalizedExpenseType === "Loading" ||
      normalizedExpenseType === "Unloading"
    ) {
      const existingExpense = await TripExpense.findOne({
        tripId: trip._id,
        legNo: currentLeg.legNo,
        expenseType: normalizedExpenseType,
      });

      if (existingExpense) {
        return res.status(400).json({
          success: false,
          message: `${normalizedExpenseType} expense already exists for journey leg ${currentLeg.legNo}`,
        });
      }
    }

    // =========================================================
    // FILE UPLOAD
    // =========================================================
    let filePath = null;

    if (billFile) {
      try {
        console.log("Uploading expense bill...");

        filePath = await uploadFile(
          billFile,
          businessId,
          `trip-expenses/${trip._id}/leg-${currentLeg.legNo}/${normalizedExpenseType.toLowerCase()}`,
        );

        console.log("Expense bill uploaded:", filePath);
      } catch (uploadError) {
        console.error("Expense bill upload error:", uploadError);

        return res.status(500).json({
          success: false,
          message: "Failed to upload expense bill",
          error: uploadError.message,
        });
      }
    }

    // =========================================================
    // PC UPDATE IN CURRENT LEG
    // =========================================================
    if (normalizedExpenseType === "PC") {
      currentLeg.PC = {
        amount: numericAmount,
        enteredAt: new Date(),
        enteredBy: driverId,
        remarks: remarks || "",
      };
    }

    // =========================================================
    // CREATE TRIP EXPENSE
    // ALL EXPENSE TYPES WILL COME HERE
    // =========================================================
    const tripExpense = new TripExpense({
      businessId,
      tripId: trip._id,
      legNo: currentLeg.legNo,
      driverId,
      expenseType: normalizedExpenseType,
      amount: numericAmount,
      filePath,
      remarks: remarks || "",
    });

    await tripExpense.save();

    console.log("TripExpense created:", tripExpense._id);

    // =========================================================
    // LINK TRIP EXPENSE TO CURRENT JOURNEY LEG
    // =========================================================
    if (!Array.isArray(currentLeg.tripExpense)) {
      currentLeg.tripExpense = [];
    }

    currentLeg.tripExpense.push(tripExpense._id);

    // =========================================================
    // CALCULATE TOTAL TRIP EXPENSE
    // =========================================================
    const allTripExpenses = await TripExpense.find({
      tripId: trip._id,
    }).lean();

    const tripExpenseTotal = allTripExpenses.reduce((sum, expense) => {
      return sum + Number(expense.amount || 0);
    }, 0);

    // =========================================================
    // CALCULATE TOTAL PC
    // =========================================================
    const pcTotal = (trip.journeyLegs || []).reduce((sum, leg) => {
      return sum + Number(leg?.PC?.amount || 0);
    }, 0);

    // =========================================================
    // TOTAL EXPENSE
    // =========================================================
    trip.totalExpense = tripExpenseTotal;

    // =========================================================
    // TOTAL EXPENSE ENTRIES
    // =========================================================
    if (!Array.isArray(trip.totalExpenseEntries)) {
      trip.totalExpenseEntries = [];
    }

    trip.totalExpenseEntries.push({
      expenseType: normalizedExpenseType,
      amount: numericAmount,
      date: new Date(),
      remarks: remarks || "",
    });

    // =========================================================
    // SAVE TRIP
    // =========================================================
    await trip.save();

    // =========================================================
    // RESPONSE
    // =========================================================
    return res.status(201).json({
      success: true,
      message: `${normalizedExpenseType} expense added successfully`,
      data: {
        tripExpense,
        trip: {
          _id: trip._id,
          currentLeg: trip.currentLeg,
          totalExpense: trip.totalExpense,
          totalExpenseEntries: trip.totalExpenseEntries,
          journeyLeg: currentLeg,
        },
      },
    });
  } catch (error) {
    console.error("createTripExpense error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to create trip expense",
      error: error.message,
    });
  }
};

exports.getTripExpenses = async (req, res) => {
  try {
    const businessId = req.user?.businessId || req.driver?.businessId;

    const { tripId } = req.params;

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    const query = {
      businessId,
      tripId,
    };

    // Optional leg filter
    if (req.query.legNo !== undefined) {
      const parsedLegNo = Number(req.query.legNo);

      if (!Number.isInteger(parsedLegNo) || parsedLegNo < 1) {
        return res.status(400).json({
          success: false,
          message: "Invalid legNo",
        });
      }

      const leg = trip.journeyLegs.find((item) => item.legNo === parsedLegNo);

      if (!leg) {
        return res.status(404).json({
          success: false,
          message: `Journey Leg ${parsedLegNo} not found`,
        });
      }

      query.legNo = parsedLegNo;
    }

    const expenses = await TripExpense.find(query)
      .populate("driverId", "driverId name mobile")
      .sort({
        legNo: 1,
        createdAt: -1,
      });

    const data = await Promise.all(
      expenses.map(async (expense) => {
        const obj = expense.toObject();

        obj.billUrl = obj.filePath
          ? await getSignedUrl(obj.filePath, businessId)
          : null;

        return obj;
      }),
    );

    return res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    console.error("getTripExpenses error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.updateTripExpense = async (req, res) => {
  try {
    const businessId = req.driver?.businessId;
    const { expenseId } = req.params;

    const { amount, expenseType, remarks } = req.body || {};

    // =================================================
    // VALIDATE BUSINESS
    // =================================================

    if (!businessId) {
      return res.status(401).json({
        success: false,
        message: "Driver authentication details are missing",
      });
    }

    // =================================================
    // FIND EXPENSE
    // =================================================

    const expense = await TripExpense.findOne({
      _id: expenseId,
      businessId,
    });

    if (!expense) {
      return res.status(404).json({
        success: false,
        message: "Expense not found",
      });
    }

    // =================================================
    // FIND TRIP
    // =================================================

    const trip = await Trip.findOne({
      _id: expense.tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    // =================================================
    // VERIFY JOURNEY LEG
    // =================================================

    const leg = (trip.journeyLegs || []).find(
      (item) => Number(item.legNo) === Number(expense.legNo),
    );

    if (!leg) {
      return res.status(404).json({
        success: false,
        message: `Journey Leg ${expense.legNo} not found`,
      });
    }

    // =================================================
    // UPDATE AMOUNT
    // =================================================

    if (amount !== undefined) {
      const parsedAmount = Number(amount);

      if (
        amount === null ||
        amount === "" ||
        Number.isNaN(parsedAmount) ||
        parsedAmount <= 0
      ) {
        return res.status(400).json({
          success: false,
          message: "Expense amount must be greater than 0",
        });
      }

      expense.amount = parsedAmount;
    }

    // =================================================
    // UPDATE EXPENSE TYPE
    // =================================================

    if (expenseType !== undefined) {
      const allowedExpenseTypes = [
        "Loading",
        "Unloading",
        "Parking",
        "Repair",
        "Miscellaneous",
        "PC",
      ];

      if (!allowedExpenseTypes.includes(expenseType)) {
        return res.status(400).json({
          success: false,
          message:
            "Invalid expense type. Allowed values: Loading, Unloading, Parking, Repair, Miscellaneous, PC",
        });
      }

      // -----------------------------------------------
      // LOADING / UNLOADING / PC UNIQUE PER LEG
      // -----------------------------------------------

      if (["Loading", "Unloading", "PC"].includes(expenseType)) {
        const existingExpense = await TripExpense.findOne({
          businessId,
          tripId: expense.tripId,
          legNo: expense.legNo,
          expenseType,
          _id: {
            $ne: expense._id,
          },
        });

        if (existingExpense) {
          return res.status(400).json({
            success: false,
            message: `${expenseType} expense already exists for Leg ${expense.legNo}`,
          });
        }
      }

      expense.expenseType = expenseType;
    }

    // =================================================
    // UPDATE REMARKS
    // =================================================

    if (remarks !== undefined) {
      expense.remarks = remarks;
    }

    // =================================================
    // REPLACE BILL
    // =================================================

    if (req.file) {
      const oldBill = expense.filePath;

      const newBill = await uploadFile(
        req.file,
        businessId,
        `trip-expenses/${expense.tripId}/leg-${expense.legNo}/${expense.expenseType.toLowerCase()}`,
      );

      if (!newBill) {
        return res.status(500).json({
          success: false,
          message: "Failed to upload expense bill",
        });
      }

      expense.filePath = newBill;

      // Save new file reference first.
      await expense.save();

      // Delete old file only after successful save.
      if (oldBill) {
        try {
          await deleteFile(oldBill, businessId);
        } catch (deleteError) {
          console.error("Failed to delete old expense bill:", deleteError);
        }
      }
    } else {
      // Save normal expense changes.
      await expense.save();
    }

    // =================================================
    // GET ALL EXPENSES FOR THIS TRIP
    // =================================================

    const allExpenses = await TripExpense.find({
      businessId,
      tripId: trip._id,
    }).sort({
      createdAt: 1,
    });

    // =================================================
    // RECALCULATE TOTAL EXPENSE
    // =================================================

    trip.totalExpense = allExpenses.reduce(
      (sum, item) => sum + Number(item.amount || 0),
      0,
    );

    // =================================================
    // REBUILD totalExpenseEntries
    //
    // IMPORTANT:
    // This is an ARRAY, NOT A NUMBER.
    // =================================================

    trip.totalExpenseEntries = allExpenses.map((item) => ({
      expenseId: item._id,
      legNo: item.legNo,
      expenseType: item.expenseType,
      amount: Number(item.amount || 0),
      date: item.createdAt || new Date(),
      remarks: item.remarks || "",
    }));

    // =================================================
    // SAVE TRIP
    // =================================================

    await trip.save();

    // =================================================
    // RESPONSE
    // =================================================

    return res.status(200).json({
      success: true,
      message: "Trip expense updated successfully by admin",
      data: expense,
      tripSummary: {
        totalExpense: trip.totalExpense,
        totalExpenseEntries: trip.totalExpenseEntries,
      },
    });
  } catch (error) {
    console.error("updateTripExpense error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to update trip expense",
    });
  }
};

exports.deleteTripExpense = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const { expenseId } = req.params;

    const expense = await TripExpense.findOne({
      _id: expenseId,
      businessId,
    });

    if (!expense) {
      return res.status(404).json({
        success: false,
        message: "Expense not found",
      });
    }

    const trip = await Trip.findOne({
      _id: expense.tripId,
      businessId,
    });

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    if (expense.filePath) {
      await deleteFile(expense.filePath, businessId);
    }

    await expense.deleteOne();

    /*
     * Recalculate overall Trip expense totals
     */
    const allExpenses = await TripExpense.find({
      businessId,
      tripId: trip._id,
    });

    trip.totalExpense = allExpenses.reduce(
      (sum, item) => sum + Number(item.amount || 0),
      0,
    );

    trip.totalExpenseEntries = allExpenses.length;

    await trip.save();

    return res.status(200).json({
      success: true,
      message: `Expense deleted successfully from Leg ${expense.legNo}`,
    });
  } catch (error) {
    console.error("deleteTripExpense error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/*=========================================
    Ledger
==========================================*/
// single trip ledger
exports.getTripLedger = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const { tripId } = req.params;

    const trip = await Trip.findOne({
      _id: tripId,
      businessId,
    })
      .populate("vehicleId", "regNo")
      .populate("vendorId", "companyName vendorName")
      .populate("vendorVehicleId")
      .populate("journeyLegs.driver1", "driverId name mobile")
      .populate("journeyLegs.driver2", "driverId name mobile")
      .populate("journeyLegs.customerId", "customerId companyName")
      .populate(
        "journeyLegs.brokerId",
        "brokerId companyName commissionType commissionValue",
      )
      .lean();

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    const round = (value) =>
      Number(Number(value || 0).toFixed(2));

    /* -----------------------------------------
       Fuel
       Maintained separately from trip expenses
    ------------------------------------------ */

    const fuelCost = Number(trip.totalFuelCost || 0);
    const fuelQuantity = Number(trip.totalFuelQuantity || 0);
    const totalFuelEntries = Number(trip.totalFuelEntries || 0);

    /* -----------------------------------------
       Trip Expenses
       Only Loading, Unloading and PC
    ------------------------------------------ */

    const expenses = await TripExpense.find({
      businessId,
      tripId,
      expenseType: {
        $in: ["Loading", "Unloading", "PC"],
      },
    }).lean();

    const getExpense = (type) =>
      expenses
        .filter((expense) => expense.expenseType === type)
        .reduce(
          (sum, expense) => sum + Number(expense.amount || 0),
          0,
        );

    const loadingExpense = getExpense("Loading");
    const unloadingExpense = getExpense("Unloading");
    const parkingExpense = getExpense("PC");

    /* -----------------------------------------
       Weighbridge
       Stored inside each journey leg
    ------------------------------------------ */

    const weighbridgeExpense = trip.journeyLegs.reduce(
      (sum, leg) =>
        sum + Number(leg.weighbridge?.weighbridgeFee || 0),
      0,
    );

    /* -----------------------------------------
       Driver Advance
       Array inside every journey leg
    ------------------------------------------ */

    const driverAdvance = trip.journeyLegs.reduce(
      (tripTotal, leg) => {
        const legAdvance = Array.isArray(leg.driverAdvance)
          ? leg.driverAdvance.reduce(
              (sum, item) =>
                sum + Number(item.amount || 0),
              0,
            )
          : 0;

        return tripTotal + legAdvance;
      },
      0,
    );

    /* -----------------------------------------
       Freight
       Per journey leg
    ------------------------------------------ */

    const freightAmount = trip.journeyLegs.reduce(
      (sum, leg) =>
        sum + Number(leg.estimatedFreightAmount || 0),
      0,
    );

    /* -----------------------------------------
       Total Trip Expense
       Fuel, Repair and Miscellaneous excluded
    ------------------------------------------ */

    const totalExpense =
      loadingExpense +
      unloadingExpense +
      parkingExpense +
      weighbridgeExpense;

    /* -----------------------------------------
       Profit
    ------------------------------------------ */

    const profit = freightAmount - totalExpense;

    /* -----------------------------------------
       Driver Settlement

       Fixed Salary - Advance + Trip Expenses
    ------------------------------------------ */

    const driverSalary = Number(trip.driverSalary || 0);

    const remainingSalary = driverSalary - driverAdvance;

    const officeShouldPay =
      remainingSalary + totalExpense;

    /* -----------------------------------------
       Leg-wise Ledger
    ------------------------------------------ */

    const legs = trip.journeyLegs.map((leg) => {
      const legFreight = Number(
        leg.estimatedFreightAmount || 0,
      );

      const legAdvance = Array.isArray(leg.driverAdvance)
        ? leg.driverAdvance.reduce(
            (sum, item) =>
              sum + Number(item.amount || 0),
            0,
          )
        : 0;

      const legWeighbridge = Number(
        leg.weighbridge?.weighbridgeFee || 0,
      );

      const legExpenses = expenses.filter(
        (expense) =>
          Number(expense.legNo) === Number(leg.legNo),
      );

      const legLoading = legExpenses
        .filter((e) => e.expenseType === "Loading")
        .reduce(
          (sum, e) => sum + Number(e.amount || 0),
          0,
        );

      const legUnloading = legExpenses
        .filter((e) => e.expenseType === "Unloading")
        .reduce(
          (sum, e) => sum + Number(e.amount || 0),
          0,
        );

      const legPC = legExpenses
        .filter((e) => e.expenseType === "PC")
        .reduce(
          (sum, e) => sum + Number(e.amount || 0),
          0,
        );

      const legExpenseTotal =
        legLoading +
        legUnloading +
        legPC +
        legWeighbridge;

      return {
        legNo: leg.legNo,

        from: leg.from,
        to: leg.to,

        legStatus: leg.legStatus,

        customer: leg.customerId
          ? {
              _id: leg.customerId._id,
              customerId: leg.customerId.customerId,
              companyName: leg.customerId.companyName,
            }
          : null,

        broker: leg.brokerId
          ? {
              _id: leg.brokerId._id,
              brokerId: leg.brokerId.brokerId,
              companyName: leg.brokerId.companyName,
            }
          : null,

        driver1: leg.driver1 || null,
        driver2: leg.driver2 || null,

        income: {
          freightAmount: round(legFreight),
        },

        expenses: {
          loadingExpense: round(legLoading),
          unloadingExpense: round(legUnloading),
          parkingExpense: round(legPC),
          weighbridgeExpense: round(legWeighbridge),

          totalExpense: round(legExpenseTotal),

          // driverAdvance: round(legAdvance),
        },

        driverAdvanceHistory: leg.driverAdvance || [],
      };
    });

    /* -----------------------------------------
       Final Response
    ------------------------------------------ */

    return res.status(200).json({
      success: true,

      data: {
        trip: {
          tripId: trip._id,
          tripNo: trip.tripNo,
          journeyType: trip.journeyType,
          currentLeg: trip.currentLeg,
          tripStatus: trip.tripStatus,
          vehicle: trip.vehicleId,
          vendor: trip.vendorId,
          vendorVehicle: trip.vendorVehicleId,
        },

        income: {
          freightAmount: round(freightAmount),
        },

        // Fuel is separate
        fuel: {
          fuelCost: round(fuelCost),
          fuelQuantity,
          totalFuelEntries,
        },

        // All expenses across all journey legs
        expenses: {
          loadingExpense: round(loadingExpense),
          unloadingExpense: round(unloadingExpense),
          parkingExpense: round(parkingExpense),
          weighbridgeExpense: round(weighbridgeExpense),

          totalExpense: round(totalExpense),

          driverAdvance: round(driverAdvance),
        },

        summary: {
          totalExpense: round(totalExpense),
          profit: round(profit),
        },

        driverSettlement: {
          driverSalary: round(driverSalary),

          advanceGiven: round(driverAdvance),

          remainingSalary: round(remainingSalary),

          actualExpense: round(totalExpense),

          officeShouldPay: round(officeShouldPay),
        },

        legs,
      },
    });

  } catch (error) {
    console.error("getTripLedger error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// All over trips dashboard
exports.getLedgerDashboard = async (req, res) => {
  try {
    const businessId = req.user.businessId;

    const trips = await Trip.find({ businessId }).lean();

    const tripIds = trips.map((trip) => trip._id);

    const expenses =
      tripIds.length > 0
        ? await TripExpense.find({
            businessId,
            tripId: { $in: tripIds },
          }).lean()
        : [];

    let freight = 0;
    let driverAdvance = 0;
    let fuel = 0;

    let loading = 0;
    let unloading = 0;
    let parking = 0;
    let repair = 0;
    let miscellaneous = 0;
    let weighbridge = 0;

    let totalDriverSalary = 0;
    let totalRemainingSalary = 0;
    let totalActualExpense = 0;
    let officeShouldPay = 0;

    const round = (value) =>
      Number(Number(value || 0).toFixed(2));

    /* -----------------------------------------
       Trip + Leg totals
    ------------------------------------------ */

    trips.forEach((trip) => {
      const legs = trip.journeyLegs || [];

      legs.forEach((leg) => {
        // Freight
        freight += Number(leg.estimatedFreightAmount || 0);

        // Driver advance
        if (Array.isArray(leg.driverAdvance)) {
          driverAdvance += leg.driverAdvance.reduce(
            (sum, item) => sum + Number(item.amount || 0),
            0,
          );
        }

        // Weighbridge
        weighbridge += Number(
          leg.weighbridge?.weighbridgeFee || 0,
        );
      });

      // Fuel remains separate
      fuel += Number(trip.totalFuelCost || 0);
    });

    /* -----------------------------------------
       Expense totals
    ------------------------------------------ */

    expenses.forEach((expense) => {
      const amount = Number(expense.amount || 0);

      switch (expense.expenseType) {
        case "Loading":
          loading += amount;
          break;

        case "Unloading":
          unloading += amount;
          break;

        case "PC":
          parking += amount;
          break;

        case "Repair":
          repair += amount;
          break;

        case "Miscellaneous":
          miscellaneous += amount;
          break;
      }
    });

    /* -----------------------------------------
       Total Expense
       Same calculation as getTripLedger
    ------------------------------------------ */

    const totalExpense =
      loading +
      unloading +
      parking +
      weighbridge;

    /* -----------------------------------------
       Profit
    ------------------------------------------ */

    const profit = freight - totalExpense;

    /* -----------------------------------------
       Driver Settlement
       Calculate trip by trip
    ------------------------------------------ */

    trips.forEach((trip) => {
      const legs = trip.journeyLegs || [];

      // Advance given for this trip
      const tripAdvance = legs.reduce((total, leg) => {
        if (!Array.isArray(leg.driverAdvance)) {
          return total;
        }

        return (
          total +
          leg.driverAdvance.reduce(
            (sum, item) => sum + Number(item.amount || 0),
            0,
          )
        );
      }, 0);

      // Only Loading, Unloading and PC expenses
      const tripExpenses = expenses.filter(
        (expense) =>
          expense.tripId.toString() === trip._id.toString(),
      );

      const tripLoading = tripExpenses
        .filter((expense) => expense.expenseType === "Loading")
        .reduce(
          (sum, expense) => sum + Number(expense.amount || 0),
          0,
        );

      const tripUnloading = tripExpenses
        .filter((expense) => expense.expenseType === "Unloading")
        .reduce(
          (sum, expense) => sum + Number(expense.amount || 0),
          0,
        );

      const tripPC = tripExpenses
        .filter((expense) => expense.expenseType === "PC")
        .reduce(
          (sum, expense) => sum + Number(expense.amount || 0),
          0,
        );

      // Weighbridge for this trip
      const tripWeighbridge = legs.reduce(
        (sum, leg) =>
          sum + Number(leg.weighbridge?.weighbridgeFee || 0),
        0,
      );

      const actualExpense =
        tripLoading +
        tripUnloading +
        tripPC +
        tripWeighbridge;

      /*
       * Driver salary
       * Assumption: salary is stored in trip.driverSalary
       */
      const tripDriverSalary = Number(trip.driverSalary || 0);

      const remainingSalary = tripDriverSalary - tripAdvance;

      // Final amount office should pay after advance
      const tripOfficeShouldPay =
        remainingSalary + actualExpense;

      totalDriverSalary += tripDriverSalary;
      totalRemainingSalary += remainingSalary;
      totalActualExpense += actualExpense;
      officeShouldPay += tripOfficeShouldPay;
    });

    return res.status(200).json({
      success: true,

      data: {
        income: {
          freight: round(freight),
        },

        expenses: {
          fuel: round(fuel),

          loading: round(loading),

          unloading: round(unloading),

          parking: round(parking),

          weighbridge: round(weighbridge),

          repair: round(repair),

          miscellaneous: round(miscellaneous),
        },

        summary: {
          totalTrips: trips.length,

          completedTrips: trips.filter(
            (trip) => trip.tripStatus === "Completed",
          ).length,

          closedTrips: trips.filter(
            (trip) => trip.tripStatus === "Closed",
          ).length,

          runningTrips: trips.filter(
            (trip) =>
              !["Completed", "Closed"].includes(trip.tripStatus),
          ).length,

          totalExpense: round(totalExpense),

          profit: round(profit),
        },

        driverSettlement: {
          driverSalary: round(totalDriverSalary),

          advanceGiven: round(driverAdvance),

          remainingSalary: round(totalRemainingSalary),

          actualExpense: round(totalActualExpense),

          officeShouldPay: round(officeShouldPay),
        },
      },
    });
  } catch (error) {
    console.error("getLedgerDashboard error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// customer ledger
exports.getCustomerLedger = async (req, res) => {
  try {
    const businessId = req.user.businessId;

    const trips = await Trip.find({
      businessId,
      "journeyLegs.customerId": {
        $exists: true,
        $ne: null,
      },
    })
      .populate("journeyLegs.customerId", "customerId companyName")
      .lean();

    const ledger = {};

    trips.forEach((trip) => {
      trip.journeyLegs.forEach((leg) => {
        if (!leg.customerId) {
          return;
        }

        const customer = leg.customerId;

        const customerId = customer._id.toString();

        if (!ledger[customerId]) {
          ledger[customerId] = {
            customerId,

            customerCode: customer.customerId,

            companyName: customer.companyName,

            totalTrips: 0,

            freightAmount: 0,

            receivedAmount: 0,

            balance: 0,
          };
        }

        /*
         * One customer-linked journey leg
         * counts as one ledger transaction.
         */
        ledger[customerId].totalTrips += 1;

        ledger[customerId].freightAmount += Number(
          leg.estimatedFreightAmount || 0,
        );

        /*
         * Payment module is not implemented yet.
         */
        ledger[customerId].receivedAmount = 0;

        ledger[customerId].balance =
          ledger[customerId].freightAmount - ledger[customerId].receivedAmount;
      });
    });

    return res.status(200).json({
      success: true,
      data: Object.values(ledger),
    });
  } catch (error) {
    console.error("getCustomerLedger error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getCustomerLedgerById = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const { customerId } = req.params;

    const customer = await Customer.findOne({
      _id: customerId,
      businessId,
    }).select("customerId companyName");

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Customer not found",
      });
    }

    const trips = await Trip.find({
      businessId,
      "journeyLegs.customerId": customerId,
    })
      .populate("vehicleId", "regNo")
      .populate("journeyLegs.driver1", "driverId name")
      .populate("journeyLegs.driver2", "driverId name")
      .sort({
        createdAt: -1,
      })
      .lean();

    const data = [];

    trips.forEach((trip) => {
      trip.journeyLegs.forEach((leg) => {
        if (
          !leg.customerId ||
          leg.customerId._id?.toString() !== customerId.toString()
        ) {
          return;
        }

        const freight = Number(leg.estimatedFreightAmount || 0);

        const received = 0;

        data.push({
          tripId: trip._id,

          tripNo: trip.tripNo,

          legNo: leg.legNo,

          tripDate: trip.createdAt,

          vehicleNo: trip.vehicleId?.regNo || "-",

          driverName: leg.driver1?.name || leg.driver1?.driverName || "-",

          origin: leg.from || "-",

          destination: leg.to || "-",

          legStatus: leg.legStatus,

          tripStatus: trip.tripStatus,

          freightAmount: freight,

          receivedAmount: received,

          balance: freight - received,

          paymentStatus: received >= freight ? "Paid" : "Pending",
        });
      });
    });

    const totalFreight = data.reduce(
      (sum, item) => sum + Number(item.freightAmount || 0),
      0,
    );

    const totalReceived = data.reduce(
      (sum, item) => sum + Number(item.receivedAmount || 0),
      0,
    );

    return res.status(200).json({
      success: true,

      data: {
        customer: {
          _id: customer._id,

          customerId: customer.customerId,

          companyName: customer.companyName,
        },

        summary: {
          totalTrips: data.length,

          freightAmount: totalFreight,

          receivedAmount: totalReceived,

          balance: totalFreight - totalReceived,
        },

        trips: data,
      },
    });
  } catch (error) {
    console.error("getCustomerLedgerById error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// broker ledger
exports.getBrokerLedger = async (req, res) => {
  try {
    const businessId = req.user.businessId;

    const trips = await Trip.find({
      businessId,
      "journeyLegs.brokerId": {
        $exists: true,
        $ne: null,
      },
    })
      .populate(
        "journeyLegs.brokerId",
        "brokerId companyName commissionType commissionValue",
      )
      .lean();

    const ledger = {};

    trips.forEach((trip) => {
      trip.journeyLegs.forEach((leg) => {
        if (!leg.brokerId) {
          return;
        }

        const broker = leg.brokerId;

        const brokerId = broker._id.toString();

        if (!ledger[brokerId]) {
          ledger[brokerId] = {
            brokerId,

            brokerCode: broker.brokerId,

            companyName: broker.companyName,

            totalTrips: 0,

            freightAmount: 0,

            payableAmount: 0,

            paidAmount: 0,

            balance: 0,
          };
        }

        ledger[brokerId].totalTrips += 1;

        const freight = Number(leg.estimatedFreightAmount || 0);

        ledger[brokerId].freightAmount += freight;

        /*
         * Commission/payment module is not
         * finalized yet.
         */
        ledger[brokerId].payableAmount += 0;

        ledger[brokerId].paidAmount = 0;

        ledger[brokerId].balance =
          ledger[brokerId].payableAmount - ledger[brokerId].paidAmount;
      });
    });

    return res.status(200).json({
      success: true,
      data: Object.values(ledger),
    });
  } catch (error) {
    console.error("getBrokerLedger error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getBrokerLedgerById = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const { brokerId } = req.params;

    const broker = await Broker.findOne({
      _id: brokerId,
      businessId,
    }).select("brokerId companyName commissionType commissionValue");

    if (!broker) {
      return res.status(404).json({
        success: false,
        message: "Broker not found",
      });
    }

    const trips = await Trip.find({
      businessId,
      "journeyLegs.brokerId": brokerId,
    })
      .populate("vehicleId", "regNo")
      .populate("journeyLegs.driver1", "driverId name")
      .sort({
        createdAt: -1,
      })
      .lean();

    const data = [];

    trips.forEach((trip) => {
      trip.journeyLegs.forEach((leg) => {
        if (
          !leg.brokerId ||
          leg.brokerId._id?.toString() !== brokerId.toString()
        ) {
          return;
        }

        const freight = Number(leg.estimatedFreightAmount || 0);

        /*
         * Commission calculation should be
         * finalized according to your business rule.
         *
         * For now we don't invent a payable amount.
         */
        let commissionAmount = 0;

        if (broker.commissionType === "Percentage") {
          commissionAmount =
            freight * (Number(broker.commissionValue || 0) / 100);
        }

        if (broker.commissionType === "Fixed") {
          commissionAmount = Number(broker.commissionValue || 0);
        }

        const paid = 0;

        data.push({
          tripId: trip._id,

          tripNo: trip.tripNo,

          legNo: leg.legNo,

          tripDate: trip.createdAt,

          vehicleNo: trip.vehicleId?.regNo || "-",

          driverName: leg.driver1?.name || leg.driver1?.driverName || "-",

          origin: leg.from || "-",

          destination: leg.to || "-",

          legStatus: leg.legStatus,

          tripStatus: trip.tripStatus,

          freightAmount: freight,

          commissionAmount,

          paidAmount: paid,

          balance: commissionAmount - paid,

          paymentStatus: paid >= commissionAmount ? "Paid" : "Pending",
        });
      });
    });

    const totalFreight = data.reduce(
      (sum, item) => sum + Number(item.freightAmount || 0),
      0,
    );

    const totalCommission = data.reduce(
      (sum, item) => sum + Number(item.commissionAmount || 0),
      0,
    );

    const totalPaid = data.reduce(
      (sum, item) => sum + Number(item.paidAmount || 0),
      0,
    );

    return res.status(200).json({
      success: true,

      data: {
        broker: {
          _id: broker._id,

          brokerId: broker.brokerId,

          companyName: broker.companyName,

          commissionType: broker.commissionType,

          commissionValue: broker.commissionValue,
        },

        summary: {
          totalTrips: data.length,

          freightAmount: totalFreight,

          payableAmount: totalCommission,

          paidAmount: totalPaid,

          balance: totalCommission - totalPaid,
        },

        trips: data,
      },
    });
  } catch (error) {
    console.error("getBrokerLedgerById error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
