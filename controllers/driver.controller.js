const Driver = require("../models/Driver");
const Vehicle = require("../models/Vehicle");
const Trip = require("../models/Trip");
const FuelEntry = require("../models/FuelEntry");
const TripExpense = require("../models/TripExpense");
const mongoose = require("mongoose");

const {
  uploadFile,
  getSignedUrl,
  deleteFile,
  replaceFile,
} = require("../utils/gcpUpload");

const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");

/* =========================================================
   CREATE DRIVER
========================================================= */

exports.createDriver = async (req, res) => {
  try {
    const businessId = req.user.businessId;

    const { userName, password, mobile, dlNo } = req.body;

    // =====================================================
    // REQUIRED LOGIN FIELDS
    // =====================================================

    if (!userName || !password) {
      return res.status(400).json({
        success: false,
        message: "Username and password are required",
      });
    }

    // =====================================================
    // DUPLICATE USERNAME
    // =====================================================

    const existingUsername = await Driver.findOne({
      businessId,
      userName: userName.toLowerCase(),
    });

    if (existingUsername) {
      return res.status(400).json({
        success: false,
        message: "Username already exists",
      });
    }

    // =====================================================
    // DUPLICATE MOBILE
    // =====================================================

    const existingMobile = await Driver.findOne({
      businessId,
      mobile,
    });

    if (existingMobile) {
      return res.status(400).json({
        success: false,
        message: "Mobile number already exists",
      });
    }

    // =====================================================
    // DUPLICATE LICENSE
    // =====================================================

    if (dlNo) {
      const existingLicense = await Driver.findOne({
        businessId,
        dlNo: dlNo.toUpperCase(),
      });

      if (existingLicense) {
        return res.status(400).json({
          success: false,
          message: "License already exists",
        });
      }
    }

    // =====================================================
    // HASH PASSWORD
    // =====================================================

    const hashedPassword = await bcrypt.hash(password, 10);

    // =====================================================
    // CREATE DRIVER
    // =====================================================

    const driver = await Driver.create({
      businessId,
      ...req.body,
      userName: userName.toLowerCase(),
      password: hashedPassword,
      ...(dlNo && {
        dlNo: dlNo.toUpperCase(),
      }),
    });

    // =====================================================
    // RESPONSE
    // =====================================================

    const driverResponse = driver.toObject();

    delete driverResponse.password;

    return res.status(201).json({
      success: true,
      message: "Driver created successfully",
      data: driverResponse,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: "Username or driver ID already exists",
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* =========================================================
   GET ALL DRIVERS
========================================================= */

exports.getDrivers = async (req, res) => {
  try {
    const businessId = req.user.businessId;

    const drivers = await Driver.find({
      businessId,
    })
      .populate("vehicle.vehicleId")
      .populate("currentTripId", "tripNo tripStatus currentLeg")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: drivers.length,
      data: drivers,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* =========================================================
   GET SINGLE DRIVER
========================================================= */

exports.getDriver = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const { driverId } = req.params;

    const driver = await Driver.findOne({
      _id: driverId,
      businessId,
    })
      .populate("vehicle.vehicleId")
      .populate("currentTripId", "tripNo tripStatus currentLeg journeyType");

    if (!driver) {
      return res.status(404).json({
        success: false,
        message: "Driver not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: driver,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* =========================================================
   UPDATE DRIVER
========================================================= */

exports.updateDriver = async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const { driverId } = req.params;

    // =====================================================
    // CHECK DRIVER
    // =====================================================

    const driver = await Driver.findOne({
      _id: driverId,
      businessId,
    }).select("+password");

    if (!driver) {
      return res.status(404).json({
        success: false,
        message: "Driver not found",
      });
    }

    // =====================================================
    // DUPLICATE USERNAME
    // =====================================================

    if (req.body.userName) {
      const existingUsername = await Driver.findOne({
        businessId,
        userName: req.body.userName.toLowerCase(),
        _id: {
          $ne: driverId,
        },
      });

      if (existingUsername) {
        return res.status(400).json({
          success: false,
          message: "Username already exists",
        });
      }
    }

    // =====================================================
    // DUPLICATE MOBILE
    // =====================================================

    if (req.body.mobile) {
      const existingMobile = await Driver.findOne({
        businessId,
        mobile: req.body.mobile,
        _id: {
          $ne: driverId,
        },
      });

      if (existingMobile) {
        return res.status(400).json({
          success: false,
          message: "Mobile number already exists",
        });
      }
    }

    // =====================================================
    // DUPLICATE LICENSE
    // =====================================================

    if (req.body.dlNo) {
      const existingLicense = await Driver.findOne({
        businessId,
        dlNo: req.body.dlNo.toUpperCase(),
        _id: {
          $ne: driverId,
        },
      });

      if (existingLicense) {
        return res.status(400).json({
          success: false,
          message: "License already exists",
        });
      }
    }

    // =====================================================
    // PREPARE UPDATE
    // =====================================================

    const updateData = {
      ...req.body,
    };

    // =====================================================
    // USERNAME
    // =====================================================

    if (req.body.userName) {
      updateData.userName = req.body.userName.toLowerCase();
    }

    // =====================================================
    // PASSWORD
    // =====================================================

    if (req.body.password) {
      updateData.password = await bcrypt.hash(req.body.password, 10);
    }

    // =====================================================
    // LICENSE
    // =====================================================

    if (req.body.dlNo) {
      updateData.dlNo = req.body.dlNo.toUpperCase();
    }

    // =====================================================
    // UPDATE
    // =====================================================

    const updatedDriver = await Driver.findOneAndUpdate(
      {
        _id: driverId,
        businessId,
      },
      updateData,
      {
        new: true,
        runValidators: true,
      },
    )
      .populate("vehicle.vehicleId")
      .populate("currentTripId", "tripNo tripStatus currentLeg journeyType");

    // =====================================================
    // REMOVE PASSWORD
    // =====================================================

    const driverResponse = updatedDriver.toObject();

    delete driverResponse.password;

    return res.status(200).json({
      success: true,
      message: "Driver updated successfully",
      data: driverResponse,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: "Username or driver ID already exists",
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* =========================================================
   UPDATE DRIVER LOCATION
========================================================= */

exports.updateDriverLocation = async (req, res) => {
  try {
    const businessId = req.driver?.businessId;
    const { driverId } = req.params;

    const { lat, lng } = req.body;

    if (lat === undefined || lng === undefined) {
      return res.status(400).json({
        success: false,
        message: "Latitude and Longitude are required",
      });
    }

    const driver = await Driver.findOneAndUpdate(
      {
        _id: driverId,
        businessId,
      },
      {
        lat: Number(lat),
        lng: Number(lng),
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!driver) {
      return res.status(404).json({
        success: false,
        message: "Driver not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Driver location updated successfully",
      data: {
        _id: driver._id,
        driverId: driver.driverId,
        name: driver.name,
        lat: driver.lat,
        lng: driver.lng,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

/* =========================================================
   DELETE DRIVER
========================================================= */

exports.deleteDriver = async (req, res) => {
  try {
    const businessId = req.user.businessId;

    const driver = await Driver.findOne({
      _id: req.params.driverId,
      businessId,
    });

    if (!driver) {
      return res.status(404).json({
        success: false,
        message: "Driver not found",
      });
    }

    await Driver.deleteOne({
      _id: req.params.driverId,
      businessId,
    });

    return res.status(200).json({
      success: true,
      message: "Driver deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* =========================================================
   DRIVER DASHBOARD
========================================================= */

exports.getDriverDashboard = async (req, res) => {
  try {
    const businessId = req.user.businessId;

    const drivers = await Driver.find({
      businessId,
    })
      .populate("vehicle.vehicleId")
      .sort({ createdAt: -1 });

    const totalDrivers = drivers.length;

    const available = drivers.filter(
      (d) => d.availableStatus === "Available",
    ).length;

    const reserved = drivers.filter(
      (d) => d.availableStatus === "Reserved",
    ).length;

    const onTrip = drivers.filter(
      (d) => d.availableStatus === "On Trip",
    ).length;

    const onLeave = drivers.filter(
      (d) => d.availableStatus === "On Leave",
    ).length;

    // Latest Driver model also contains:
    // Resting / Sick Leave / Inactive

    const resting = drivers.filter(
      (d) => d.availableStatus === "Resting",
    ).length;

    const sickLeave = drivers.filter(
      (d) => d.availableStatus === "Sick Leave",
    ).length;

    const inactive = drivers.filter(
      (d) => d.availableStatus === "Inactive",
    ).length;

    const assigned = drivers.filter(
      (d) => d.vehicle?.status === "Assigned",
    ).length;

    const unassigned = drivers.filter(
      (d) => d.vehicle?.status === "Unassigned",
    ).length;

    // =====================================================
    // LICENSE EXPIRY
    // =====================================================

    const today = new Date();

    let licenseExpiring = 0;

    drivers.forEach((driver) => {
      if (!driver.licenseExpiryDate) {
        return;
      }

      const expiry = new Date(driver.licenseExpiryDate);

      const diffDays = Math.ceil((expiry - today) / (1000 * 60 * 60 * 24));

      if (diffDays >= 0 && diffDays <= 30) {
        licenseExpiring++;
      }
    });

    // =====================================================
    // ACTIVE TRIPS
    // =====================================================

    const activeTrips = await Trip.find({
      businessId,
      tripStatus: {
        $in: [
          "Pre Trip Pending",
          "Inspection Pending",
          "Ready For Loading",
          "Reached Pickup",
          "Loading",
          "Documents Pending",
          "Ready To Start",
          "In Transit",
          "Unloading",
          "Delivery OTP Pending",
        ],
      },
    })
      .select(
        "_id tripNo tripStatus journeyType currentLeg vehicleId journeyLegs",
      )
      .lean();

    // =====================================================
    // DRIVER DETAILS
    // =====================================================

    const driverDetails = drivers.map((driver) => {
      const driverIdString = driver._id.toString();

      // Find trip where this driver is
      // assigned to the CURRENT LEG
      const currentTrip = activeTrips.find((trip) => {
        const legIndex = (trip.currentLeg || 1) - 1;

        const currentLeg = trip.journeyLegs?.[legIndex];

        if (!currentLeg) {
          return false;
        }

        return (
          currentLeg.driver1?.toString() === driverIdString ||
          currentLeg.driver2?.toString() === driverIdString
        );
      });

      return {
        ...driver.toObject(),

        currentTrip: currentTrip
          ? {
              tripId: currentTrip._id,
              tripNo: currentTrip.tripNo,
              tripStatus: currentTrip.tripStatus,
              journeyType: currentTrip.journeyType,
              currentLeg: currentTrip.currentLeg,
              vehicleId: currentTrip.vehicleId,
            }
          : null,
      };
    });

    return res.status(200).json({
      success: true,

      data: {
        summary: {
          totalDrivers,
          available,
          reserved,
          onTrip,
          onLeave,
          resting,
          sickLeave,
          inactive,
          assigned,
          unassigned,
          licenseExpiring,
          activeTrips: activeTrips.length,
        },

        drivers: driverDetails,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* =========================================================
   INDIVIDUAL DRIVER DASHBOARD
========================================================= */

exports.getIndividualDriverDashboard = async (req, res) => {
  try {
    const businessId = req.driver.businessId;
    const { driverId } = req.params;

    // ===================================================
    // DRIVER
    // ===================================================

    const driver = await Driver.findOne({
      _id: driverId,
      businessId,
    })
      .populate("vehicle.vehicleId")
      .populate(
        "currentTripId",
        "tripNo tripStatus currentLeg journeyType",
      );

    if (!driver) {
      return res.status(404).json({
        success: false,
        message: "Driver not found",
      });
    }

    // ===================================================
    // FIND ALL TRIPS WHERE DRIVER APPEARS
    // IN ANY JOURNEY LEG
    // ===================================================

    const trips = await Trip.find({
      businessId,
      journeyLegs: {
        $elemMatch: {
          $or: [
            {
              driver1: driverId,
            },
            {
              driver2: driverId,
            },
          ],
        },
      },
    }).sort({
      createdAt: -1,
    });

    // ===================================================
    // STATUS GROUPS
    // ===================================================

    const runningStatuses = [
      "Pre Trip Pending",
      "Inspection Pending",
      "Ready For Loading",
      "Reached Pickup",
      "Loading",
      "Documents Pending",
      "Ready To Start",
      "In Transit",
      "Unloading",
      "Delivery OTP Pending",
    ];

    // ===================================================
    // COMPLETED TRIPS
    //
    // A trip is considered completed for this driver
    // when at least one leg assigned to this driver
    // has legStatus = "Completed".
    //
    // Trip itself can have tripStatus = "Closed".
    // ===================================================

    const completedTrips = trips.filter((trip) => {
      return (trip.journeyLegs || []).some(
        (leg) =>
          leg.legStatus === "Completed" &&
          (
            leg.driver1?.toString() === driverId.toString() ||
            leg.driver2?.toString() === driverId.toString()
          ),
      );
    });

    // ===================================================
    // RUNNING TRIPS
    //
    // Only consider trips where this driver has a
    // currently active/running leg.
    // ===================================================

    const runningTrips = trips.filter((trip) => {
      return runningStatuses.includes(trip.tripStatus);
    });

    // ===================================================
    // CANCELLED TRIPS
    // ===================================================

    const cancelledTrips = trips.filter(
      (trip) => trip.tripStatus === "Cancelled",
    );

    // ===================================================
    // DRIVER COMPLETED LEG DISTANCE
    // ===================================================

    const totalDistance = trips.reduce((tripSum, trip) => {
      const driverLegs = (trip.journeyLegs || []).filter(
        (leg) =>
          leg.legStatus === "Completed" &&
          (
            leg.driver1?.toString() === driverId.toString() ||
            leg.driver2?.toString() === driverId.toString()
          ),
      );

      return (
        tripSum +
        driverLegs.reduce(
          (legSum, leg) =>
            legSum + Number(leg.distanceTravelled || 0),
          0,
        )
      );
    }, 0);

    // ===================================================
    // FUEL
    // ===================================================

    const fuelEntries = await FuelEntry.find({
      businessId,
      driverId,
    });

    const totalFuel = fuelEntries.reduce(
      (sum, fuel) =>
        sum + Number(fuel.quantity || 0),
      0,
    );

    // ===================================================
    // CURRENT TRIP
    // ===================================================

    const currentTrip = trips.find((trip) => {
      if (!runningStatuses.includes(trip.tripStatus)) {
        return false;
      }

      return (trip.journeyLegs || []).some(
        (leg) =>
          leg.driver1?.toString() === driverId.toString() ||
          leg.driver2?.toString() === driverId.toString(),
      );
    });

    // ===================================================
    // TRIP HISTORY
    // ===================================================

    const tripHistory = trips.map((trip) => {
      const driverLegs = (trip.journeyLegs || []).filter(
        (leg) =>
          leg.driver1?.toString() === driverId.toString() ||
          leg.driver2?.toString() === driverId.toString(),
      );

      // -----------------------------------------------
      // DRIVER ADVANCE
      // -----------------------------------------------

      const totalDriverAdvance = driverLegs.reduce(
        (sum, leg) =>
          sum +
          (Array.isArray(leg.driverAdvance)
            ? leg.driverAdvance.reduce(
                (advanceSum, advance) =>
                  advanceSum +
                  Number(advance.amount || 0),
                0,
              )
            : 0),
        0,
      );

      // -----------------------------------------------
      // DRIVER LEG DISTANCE
      // -----------------------------------------------

      const legDistance = driverLegs.reduce(
        (sum, leg) =>
          sum +
          Number(leg.distanceTravelled || 0),
        0,
      );

      // -----------------------------------------------
      // COMPLETED LEGS
      // -----------------------------------------------

      const completedDriverLegs = driverLegs.filter(
        (leg) => leg.legStatus === "Completed",
      );

      // -----------------------------------------------
      // TRIP COMPLETION FOR THIS DRIVER
      // -----------------------------------------------

      const driverTripCompleted =
        completedDriverLegs.length > 0;

      return {
        tripId: trip._id,
        tripNo: trip.tripNo,
        journeyType: trip.journeyType,
        tripStatus: trip.tripStatus,

        currentLeg: trip.currentLeg,

        // Important for multi-leg trips
        totalDriverLegs: driverLegs.length,
        completedDriverLegs:
          completedDriverLegs.length,

        driverTripCompleted,

        distanceTravelled: legDistance,

        driverAdvance: totalDriverAdvance,

        totalFuelQuantity: Number(
          trip.totalFuelQuantity || 0,
        ),

        completedAt: trip.completedAt || null,
      };
    });

    // ===================================================
    // RESPONSE
    // ===================================================

    return res.status(200).json({
      success: true,

      data: {
        summary: {
          driverName: driver.name,

          driverCode: driver.driverId,

          mobile: driver.mobile,

          availableStatus: driver.availableStatus,

          vehicle: driver.vehicle,

          totalTrips: trips.length,

          // IMPORTANT:
          // Based on driver's completed journey legs,
          // not trip.tripStatus === "Completed"
          completedTrips: completedTrips.length,

          runningTrips: runningTrips.length,

          cancelledTrips: cancelledTrips.length,

          totalDistance,

          totalFuel,

          fuelEntries: fuelEntries.length,

          score: driver.score,

          joiningDate: driver.createdAt,

          licenseExpiryDate: driver.licenseExpiryDate,
        },

        currentTrip,

        tripHistory,
      },
    });
  } catch (error) {
    console.error(
      "getIndividualDriverDashboard error:",
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        error.message ||
        "Failed to fetch driver dashboard",
    });
  }
};

/* =========================================================
   GET CURRENT DRIVER TRIP
========================================================= */

exports.getCurrentTrip = async (req, res) => {
  try {
    const businessId = req.driver.businessId;

    const driverId = req.driver.driverId || req.driver._id;

    // =====================================================
    // FIND TRIP WHERE DRIVER IS ASSIGNED
    // TO CURRENT ACTIVE LEG
    // =====================================================

    const trips = await Trip.find({
      businessId,

      tripStatus: {
        $in: [
          "Pre Trip Pending",
          "Inspection Pending",
          "Ready For Loading",
          "Reached Pickup",
          "Loading",
          "Documents Pending",
          "Ready To Start",
          "In Transit",
          "Unloading",
          "Delivery OTP Pending",
        ],
      },

      journeyLegs: {
        $elemMatch: {
          $or: [
            {
              driver1: driverId,
            },
            {
              driver2: driverId,
            },
          ],
        },
      },
    }).sort({
      createdAt: -1,
    });

    let trip = null;

    for (const candidate of trips) {
      const legIndex = (candidate.currentLeg || 1) - 1;

      const currentLeg = candidate.journeyLegs?.[legIndex];

      if (!currentLeg) {
        continue;
      }

      const isAssigned =
        currentLeg.driver1?.toString() === driverId.toString() ||
        currentLeg.driver2?.toString() === driverId.toString();

      if (isAssigned) {
        trip = candidate;
        break;
      }
    }

    if (!trip) {
      return res.status(200).json({
        success: true,
        message: "No active trip assigned",
        data: null,
      });
    }

    // =====================================================
    // CURRENT LEG
    // =====================================================

    const currentLegIndex = (trip.currentLeg || 1) - 1;

    const currentLeg = trip.journeyLegs[currentLegIndex];

    // =====================================================
    // WEIGHBRIDGE RECEIPT
    // =====================================================

    const fileUrl = currentLeg?.weighbridge?.receiptPath
      ? await getSignedUrl(currentLeg.weighbridge.receiptPath, businessId)
      : null;

    // =====================================================
    // LOADING / UNLOADING EXPENSES
    // =====================================================

    const expenses = await TripExpense.find({
      businessId,
      tripId: trip._id,
      legNo: currentLeg.legNo,

      expenseType: {
        $in: ["Loading", "Unloading"],
      },
    }).lean();

    const loadingExpense = expenses.find((x) => x.expenseType === "Loading");

    const unloadingExpense = expenses.find(
      (x) => x.expenseType === "Unloading",
    );

    // =====================================================
    // SIGNED BILL URLS
    // =====================================================

    const loadingExpenseData = loadingExpense
      ? {
          ...loadingExpense,

          fileUrl: loadingExpense.filePath
            ? await getSignedUrl(loadingExpense.filePath, businessId)
            : null,
        }
      : null;

    const unloadingExpenseData = unloadingExpense
      ? {
          ...unloadingExpense,

          fileUrl: unloadingExpense.filePath
            ? await getSignedUrl(unloadingExpense.filePath, businessId)
            : null,
        }
      : null;

    // =====================================================
    // RESPONSE
    // =====================================================

    const tripData = trip.toObject();

    return res.status(200).json({
      success: true,

      data: {
        ...tripData,

        // Explicit current leg
        currentJourneyLeg: currentLeg,

        // Expense shortcuts
        loadingExpense: loadingExpenseData,

        unloadingExpense: unloadingExpenseData,

        // PC is already stored
        // inside currentJourneyLeg.PC

        currentLegWeighbridge: {
          ...(currentLeg.weighbridge || {}),
          fileUrl,
        },
      },
    });
  } catch (error) {
    console.error("getCurrentTrip error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* =========================================================
   DRIVER SETTLEMENT
========================================================= */


exports.getDriverSettlement = async (req, res) => {
  try {
    const { driverId } = req.params;
    const businessId = req.user?.businessId;

    const round = (value) =>
      Number(Number(value || 0).toFixed(2));

    const toNumber = (value) => {
      const num = Number(value);
      return Number.isFinite(num) ? num : 0;
    };

    if (!businessId) {
      return res.status(401).json({
        success: false,
        message: "Business authentication details are missing",
      });
    }

    if (!mongoose.Types.ObjectId.isValid(driverId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid driver ID",
      });
    }

    const driver = await Driver.findOne({
      _id: driverId,
      businessId,
    }).lean();

    if (!driver) {
      return res.status(404).json({
        success: false,
        message: "Driver not found",
      });
    }

    // Find closed trips assigned to this driver
    const trips = await Trip.find({
      businessId,
      tripStatus: "Closed",
      journeyLegs: {
        $elemMatch: {
          legStatus: "Completed",
          $or: [
            { driver1: driver._id },
            { driver2: driver._id },
          ],
        },
      },
    })
      .sort({ createdAt: 1 })
      .lean();

    const tripIds = trips.map((trip) => trip._id);

    // Fetch all expenses for these trips.
    // Expense type filtering is handled below.
    const expenses = tripIds.length
      ? await TripExpense.find({
          businessId,
          tripId: { $in: tripIds },
        }).lean()
      : [];

    const existingSettledAmount = toNumber(
      driver.settlement?.settledAmount
    );

    let totalDriverSalary = 0;
    let totalAdvance = 0;
    let totalExpense = 0;
    let totalOfficeShouldPay = 0;

    const settlementTrips = [];

    // Process each trip
    for (const trip of trips) {
      const driverLegs = (trip.journeyLegs || []).filter(
        (leg) => {
          const driver1 = leg.driver1?.toString();
          const driver2 = leg.driver2?.toString();

          return (
            leg.legStatus === "Completed" &&
            (
              driver1 === driverId.toString() ||
              driver2 === driverId.toString()
            )
          );
        }
      );

      if (!driverLegs.length) continue;

      let tripDriverSalary = 0;
      let tripAdvance = 0;
      let tripExpense = 0;
      let tripOfficeShouldPay = 0;

      const legs = [];

      // Get expenses belonging to this trip
      const tripExpenseEntries = expenses.filter(
        (expense) =>
          expense.tripId?.toString() === trip._id.toString()
      );

      // Process each driver leg
      for (
        let legIndex = 0;
        legIndex < driverLegs.length;
        legIndex++
      ) {
        const leg = driverLegs[legIndex];

        // Driver salary
        const driverSalary = toNumber(leg.driverSalary);

        // Driver advance history
        const driverAdvanceEntries = Array.isArray(
          leg.driverAdvance
        )
          ? leg.driverAdvance
          : [];

        const driverAdvance = driverAdvanceEntries.reduce(
          (sum, advance) =>
            sum + toNumber(advance.amount),
          0
        );

        // Find expenses belonging to this leg
        const legExpenseEntries = tripExpenseEntries.filter(
          (expense) => {
            if (
              expense.legNo !== undefined &&
              expense.legNo !== null
            ) {
              return (
                Number(expense.legNo) === Number(leg.legNo)
              );
            }

            // Legacy expenses without legNo
            if (driverLegs.length === 1) {
              return true;
            }

            // Assign unscoped expenses only once
            return legIndex === 0;
          }
        );

        let loading = 0;
        let unloading = 0;
        let PC = 0;
        let weighbridgeExpense = 0;

        // Calculate eligible expenses
        for (const expense of legExpenseEntries) {
          const amount = toNumber(expense.amount);

          switch (
            String(expense.expenseType || "")
              .trim()
              .toLowerCase()
          ) {
            case "loading":
              loading += amount;
              break;

            case "unloading":
              unloading += amount;
              break;

            case "pc":
              PC += amount;
              break;

            case "weighbridge":
              weighbridgeExpense += amount;
              break;

            // Fuel, Parking, Miscellaneous,
            // Repair and other expenses excluded
            default:
              break;
          }
        }

        // Embedded weighbridge amount
        const embeddedWeighbridge = toNumber(
          leg.weighbridge?.weighbridgeFee
        );

        // Prefer embedded amount.
        // Otherwise use TripExpense amount.
        const weighbridge =
          embeddedWeighbridge > 0
            ? embeddedWeighbridge
            : weighbridgeExpense;

        // Only four expenses are included
        loading = round(loading);
        unloading = round(unloading);
        PC = round(PC);

        const actualExpense = round(
          loading + unloading + PC + weighbridge
        );

        // Settlement calculation
        const remainingSalary = round(
          driverSalary - driverAdvance
        );

        const officePay = round(
          remainingSalary + actualExpense
        );

        // Update trip totals
        tripDriverSalary += driverSalary;
        tripAdvance += driverAdvance;
        tripExpense += actualExpense;
        tripOfficeShouldPay += officePay;

        // Leg response
        legs.push({
          legNo: leg.legNo,

          from: leg.from || null,
          to: leg.to || null,

          driver1: leg.driver1 || null,
          driver2: leg.driver2 || null,

          driverSalary: round(driverSalary),

          freightAmount: round(
            leg.estimatedFreightAmount
          ),

          driverAdvanceEntries,
          driverAdvance: round(driverAdvance),

          expenses: {
            loading,
            unloading,
            PC,
            weighbridge: round(weighbridge),
            totalExpense: actualExpense,
          },

          remainingSalary,
          officeShouldPay: officePay,

          legStatus: leg.legStatus,
        });
      }

      // Final trip totals
      tripDriverSalary = round(tripDriverSalary);
      tripAdvance = round(tripAdvance);
      tripExpense = round(tripExpense);
      tripOfficeShouldPay = round(tripOfficeShouldPay);

      totalDriverSalary += tripDriverSalary;
      totalAdvance += tripAdvance;
      totalExpense += tripExpense;
      totalOfficeShouldPay += tripOfficeShouldPay;

      settlementTrips.push({
        tripId: trip._id,
        tripNo: trip.tripNo || null,
        vehicleId: trip.vehicleId || null,
        vehicleNo: trip.vehicleNo || null,
        journeyType: trip.journeyType || null,
        tripStatus: trip.tripStatus || null,

        legs,

        totalDriverSalary: tripDriverSalary,
        totalAdvance: tripAdvance,
        totalExpense: tripExpense,
        officeShouldPay: tripOfficeShouldPay,
      });
    }

    // Round overall totals
    totalDriverSalary = round(totalDriverSalary);
    totalAdvance = round(totalAdvance);
    totalExpense = round(totalExpense);
    totalOfficeShouldPay = round(totalOfficeShouldPay);

    // Total payable
    const totalPayable = Math.max(
      totalOfficeShouldPay,
      0
    );

    const settledAmount = existingSettledAmount;

    const balanceAmount = Math.max(
      totalPayable - settledAmount,
      0
    );

    // Settlement status
    let status = "Pending";

    if (
      totalPayable > 0 &&
      settledAmount >= totalPayable
    ) {
      status = "Settled";
    } else if (
      settledAmount > 0 &&
      settledAmount < totalPayable
    ) {
      status = "Partial";
    }

    return res.status(200).json({
      success: true,
      message: "Driver settlement fetched successfully",

      data: {
        driver: {
          _id: driver._id,
          driverId: driver.driverId,
          userName: driver.userName,
          name: driver.name,
          mobile: driver.mobile,
        },

        settlement: {
          totalPayable,
          settledAmount,
          balanceAmount,
          status,

          lastSettledAt:
            driver.settlement?.lastSettledAt || null,

          remarks: driver.settlement?.remarks || "",
        },

        summary: {
          totalTrips: settlementTrips.length,
          totalDriverSalary,
          totalAdvance,
          totalExpense,
          totalOfficeShouldPay,
          totalDriverPayable: totalPayable,
        },

        trips: settlementTrips,
      },
    });

  } catch (error) {
    console.error("getDriverSettlement error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch driver settlement",
      error: error.message,
    });
  }
};


/* =========================================================
   SETTLE DRIVER TRIPS
========================================================= */

exports.settleDriverTrips = async (req, res) => {
  try {
    const { driverId } = req.params;
    const { amount, remarks } = req.body;
    const businessId = req.user?.businessId;

    if (!businessId) {
      return res.status(401).json({
        success: false,
        message: "Business authentication details are missing",
      });
    }

    if (!mongoose.Types.ObjectId.isValid(driverId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid driver ID",
      });
    }

    const settlementAmount = Number(amount);

    if (
      !Number.isFinite(settlementAmount) ||
      settlementAmount <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Settlement amount must be greater than 0",
      });
    }

    const driver = await Driver.findOne({
      _id: driverId,
      businessId,
    });

    if (!driver) {
      return res.status(404).json({
        success: false,
        message: "Driver not found",
      });
    }

    // Find completed trips assigned to this driver
    const trips = await Trip.find({
      businessId,
      tripStatus: "Completed",
      journeyLegs: {
        $elemMatch: {
          legStatus: "Completed",
          $or: [
            { driver1: driver._id },
            { driver2: driver._id },
          ],
        },
      },
    })
      .sort({ createdAt: 1 })
      .lean();

    const tripIds = trips.map((trip) => trip._id);

    // Fetch trip expenses
    const expenses = tripIds.length
      ? await TripExpense.find({
          businessId,
          tripId: { $in: tripIds },
          expenseType: {
            $in: ["Loading", "Unloading", "PC"],
          },
        }).lean()
      : [];

    let totalDriverSalary = 0;
    let totalAdvance = 0;
    let totalExpense = 0;
    let totalOfficeShouldPay = 0;

    const settlementTrips = [];

    // Process completed trips
    for (const trip of trips) {
      const driverLegs = (trip.journeyLegs || []).filter((leg) => {
        const driver1 = leg.driver1?.toString();
        const driver2 = leg.driver2?.toString();

        return (
          leg.legStatus === "Completed" &&
          (driver1 === driverId.toString() ||
            driver2 === driverId.toString())
        );
      });

      if (!driverLegs.length) continue;

      let tripDriverSalary = 0;
      let tripAdvance = 0;
      let tripExpense = 0;
      let tripOfficeShouldPay = 0;

      const legs = [];

      const tripExpenseEntries = expenses.filter(
        (expense) =>
          expense.tripId.toString() === trip._id.toString(),
      );

      // Process each driver leg
      for (let legIndex = 0; legIndex < driverLegs.length; legIndex++) {
        const leg = driverLegs[legIndex];

        // Driver salary
        const driverSalary = Number(leg.driverSalary || 0);

        // Driver advance history
        const driverAdvanceEntries = Array.isArray(leg.driverAdvance)
          ? leg.driverAdvance
          : [];

        const driverAdvance = driverAdvanceEntries.reduce(
          (sum, advance) => sum + Number(advance.amount || 0),
          0,
        );

        // Weighbridge expense
        const weighbridge = Number(
          leg.weighbridge?.weighbridgeFee || 0,
        );

        // Find expenses belonging to this leg
        const legExpenseEntries = tripExpenseEntries.filter((expense) => {
          if (expense.legNo !== undefined && expense.legNo !== null) {
            return Number(expense.legNo) === Number(leg.legNo);
          }

          // Legacy expenses without legNo
          if (driverLegs.length === 1) {
            return true;
          }

          // Assign unscoped expenses only once
          return legIndex === 0;
        });

        let loading = 0;
        let unloading = 0;
        let PC = 0;

        for (const expense of legExpenseEntries) {
          const expenseAmount = Number(expense.amount || 0);

          switch (
            String(expense.expenseType || "").toLowerCase()
          ) {
            case "loading":
              loading += expenseAmount;
              break;

            case "unloading":
              unloading += expenseAmount;
              break;

            case "pc":
              PC += expenseAmount;
              break;

            default:
              break;
          }
        }

        // Actual expenses paid by the driver
        const actualExpense =
          loading + unloading + PC + weighbridge;

        // Latest driver settlement formula
        const remainingSalary = driverSalary - driverAdvance;

        const officePay = remainingSalary + actualExpense;

        // Trip totals
        tripDriverSalary += driverSalary;
        tripAdvance += driverAdvance;
        tripExpense += actualExpense;
        tripOfficeShouldPay += officePay;

        // Leg response
        legs.push({
          legNo: leg.legNo,

          from: leg.from || null,
          to: leg.to || null,

          driver1: leg.driver1 || null,
          driver2: leg.driver2 || null,

          driverSalary,

          freightAmount: Number(
            leg.estimatedFreightAmount || 0,
          ),

          driverAdvanceEntries,
          driverAdvance,

          expenses: {
            loading,
            unloading,
            PC,
            weighbridge,
            totalExpense: actualExpense,
          },

          remainingSalary,
          officeShouldPay: officePay,

          legStatus: leg.legStatus,
        });
      }

      // Trip totals
      tripDriverSalary = Number(tripDriverSalary.toFixed(2));
      tripAdvance = Number(tripAdvance.toFixed(2));
      tripExpense = Number(tripExpense.toFixed(2));
      tripOfficeShouldPay = Number(tripOfficeShouldPay.toFixed(2));

      totalDriverSalary += tripDriverSalary;
      totalAdvance += tripAdvance;
      totalExpense += tripExpense;
      totalOfficeShouldPay += tripOfficeShouldPay;

      settlementTrips.push({
        tripId: trip._id,
        tripNo: trip.tripNo || null,
        vehicleId: trip.vehicleId || null,
        vehicleNo: trip.vehicleNo || null,
        journeyType: trip.journeyType || null,

        legs,

        totalDriverSalary: tripDriverSalary,
        totalAdvance: tripAdvance,
        totalExpense: tripExpense,
        officeShouldPay: tripOfficeShouldPay,
      });
    }

    const round = (value) =>
      Number(Number(value || 0).toFixed(2));

    totalDriverSalary = round(totalDriverSalary);
    totalAdvance = round(totalAdvance);
    totalExpense = round(totalExpense);
    totalOfficeShouldPay = round(totalOfficeShouldPay);

    // Total payable follows the latest settlement formula
    const totalPayable = Math.max(totalOfficeShouldPay, 0);

    // Previous settlement
    const previousSettledAmount = Number(
      driver.settlement?.settledAmount || 0,
    );

    // Outstanding balance
    const currentBalance = Math.max(
      totalPayable - previousSettledAmount,
      0,
    );

    if (currentBalance <= 0) {
      return res.status(400).json({
        success: false,
        message: "No outstanding settlement amount for this driver",
        data: {
          totalPayable,
          alreadySettled: previousSettledAmount,
          currentBalance,
        },
      });
    }

    // Prevent over settlement
    if (settlementAmount > currentBalance) {
      return res.status(400).json({
        success: false,
        message:
          "Settlement amount cannot be greater than driver's outstanding balance",
        data: {
          totalPayable,
          alreadySettled: previousSettledAmount,
          currentBalance,
          requestedAmount: settlementAmount,
        },
      });
    }

    // New settled amount
    const newSettledAmount =
      previousSettledAmount + settlementAmount;

    // New balance
    const newBalanceAmount = Math.max(
      totalPayable - newSettledAmount,
      0,
    );

    // New status
    let newStatus = "Pending";

    if (newSettledAmount >= totalPayable) {
      newStatus = "Settled";
    } else if (newSettledAmount > 0) {
      newStatus = "Partial";
    }

    // Update driver settlement
    if (!driver.settlement) {
      driver.settlement = {};
    }

    driver.settlement.totalPayable = totalPayable;
    driver.settlement.settledAmount = newSettledAmount;
    driver.settlement.balanceAmount = newBalanceAmount;
    driver.settlement.status = newStatus;
    driver.settlement.lastSettledAt = new Date();

    if (remarks !== undefined) {
      driver.settlement.remarks = remarks;
    }

    // Save calculation history
    driver.settlement.trips = settlementTrips;

    driver.markModified("settlement");

    await driver.save();

    return res.status(200).json({
      success: true,
      message: "Driver settlement completed successfully",

      data: {
        driverId: driver._id,
        driverCode: driver.driverId,

        totalPayable,

        previousSettledAmount,

        settledAmount: settlementAmount,

        totalSettledAmount: newSettledAmount,

        balanceAmount: newBalanceAmount,

        status: newStatus,

        lastSettledAt: driver.settlement.lastSettledAt,

        remarks: driver.settlement.remarks || "",

        summary: {
          totalTrips: settlementTrips.length,
          totalDriverSalary,
          totalAdvance,
          totalExpense,
          totalOfficeShouldPay,
          totalDriverPayable: totalPayable,
        },
      },
    });
  } catch (error) {
    console.error("settleDriverTrips error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to settle driver trips",
      error: error.message,
    });
  }
};
